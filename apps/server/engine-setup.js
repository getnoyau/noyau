// SPDX-License-Identifier: AGPL-3.0-only
// Engine welcome screen shown in the terminal (theme, terms of use, data consent, sign-in):
// Noyau does not accept it on the user's behalf, it flags it in the thread.
const SCREENS = [
  { engine: "antigravity", step: "terms", test: /Terms of Service & Data Use[\s\S]*(?:Navigate|Toggle)/ },
  { engine: "antigravity", step: "theme", test: /Welcome to Antigravity CLI![\s\S]*Choose your color scheme[\s\S]*Navigate/ },
  { engine: "claude", step: "code", test: /Paste code here if prompted/ },
  { engine: "claude", step: "login", test: /Select login method:[\s\S]*Claude account with subscription/ },
];
const SIGN_IN_URL = /^https:\/\/(?:claude\.ai|console\.anthropic\.com|platform\.claude\.com)\/[\w/.\-?=&%#~+:]*$/;
// Claude codes are base64url with a "#" in the middle: nothing that could become a command.
const CODE = /^[\w\-#.~]{8,500}$/;

export function engineSetupPending(pane, assistant) {
  const text = String(pane || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  const engine = assistant === "claude-design" ? "claude" : assistant;
  const screen = SCREENS.find((item) => item.engine === engine && item.test.test(text));
  if (!screen) return null;
  const url = screen.step === "code" ? signInUrl(text) : null;
  return { engine: screen.engine, step: screen.step, ...(url ? { url } : {}) };
}

// The URL is wrapped over several lines by the terminal width: rejoin it up to the next prompt.
function signInUrl(text) {
  const start = text.lastIndexOf("https://");
  if (start < 0) return null;
  const end = text.indexOf("Paste code", start);
  const url = text.slice(start, end < 0 ? undefined : end).replace(/\s+/g, "");
  return SIGN_IN_URL.test(url) ? url : null;
}

// Keys sent for a Claude sign-in step; null if the screen does not match or the code is invalid.
export function claudeSignInKeys(setup, action, code = "") {
  if (setup?.engine !== "claude") return null;
  if (action === "subscription" && setup.step === "login") return [{ key: "Enter" }];
  const clean = String(code || "").trim();
  if (action === "code" && setup.step === "code" && CODE.test(clean)) return [{ literal: clean }, { key: "Enter" }];
  return null;
}
