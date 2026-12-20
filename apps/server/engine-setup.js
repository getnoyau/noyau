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
const GOOGLE_SIGN_IN_URL = /^https:\/\/accounts\.google\.com\/[\w/.\-?=&%#~+:]*$/;
// Antigravity's Google sign-in (recorded on agy): read on the bottom of the screen only, a transcript may quote it.
const ANTIGRAVITY_CODE = /paste the authorization code below:|Then paste the authorization code, or the full URL/;
const ANTIGRAVITY_LOGIN = /You are currently not signed in\.[\s\S]*Select login method:/;
const ANTIGRAVITY_ERROR = /Got an error:([\s\S]*?)Press any key to go back\./;
const ANTIGRAVITY_AUTH_ERROR = /oauth|token|grant|auth|credential|sign.?in|log.?in/i;
// Claude codes are base64url with a "#" in the middle: nothing that could become a command.
const CODE = /^[\w\-#.~]{8,500}$/;
// Stale long-running Claude CLI processes keep an expired OAuth token in memory even after disk credentials refresh.
const CLAUDE_EXPIRED = /Login expired\s*[·•-]\s*Please run \/login|OAuth token (?:has expired|(?:has been )?revoked)\b[\s\S]{0,120}\/login|Once fixed,\s*resend your message/i;

// Claude Code's own input line: a sign-in menu replaces it, so a menu above it is only quoted text.
const CLAUDE_COMPOSER = /⏵⏵|shift\+tab to cycle|\? for shortcuts/i;

// "refused": the sign-in menu was opened over a message the expired sign-in refused.
export function engineSetupPending(pane, assistant) {
  const text = String(pane || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  const engine = assistant === "claude-design" ? "claude" : assistant;
  if (engine === "antigravity") {
    const google = antigravitySignIn(text);
    if (google) return google;
  }
  const tail = text.split("\n").filter((line) => line.trim()).slice(-12).join("\n");
  const isQuoted = engine === "claude" && CLAUDE_COMPOSER.test(tail);
  const screen = isQuoted ? null : SCREENS.find((item) => item.engine === engine && item.test.test(text));
  if (screen) {
    const url = screen.step === "code" ? signInUrl(text) : null;
    if (screen.step === "terms") return { engine: screen.engine, step: "terms", ...termsState(text) };
    return { engine: screen.engine, step: screen.step, ...(url ? { url } : {}), ...(engine === "claude" && CLAUDE_EXPIRED.test(text) ? { refused: true } : {}) };
  }
  if (engine === "claude" && CLAUDE_EXPIRED.test(tail)) return { engine: "claude", step: "expired", refused: true };
  return null;
}

// The URL is wrapped over several lines by the terminal width: rejoin it up to the next prompt.
function signInUrl(text) {
  const start = text.lastIndexOf("https://");
  if (start < 0) return null;
  const end = text.indexOf("Paste code", start);
  const url = text.slice(start, end < 0 ? undefined : end).replace(/\s+/g, "");
  return SIGN_IN_URL.test(url) ? url : null;
}

function antigravitySignIn(text) {
  const bottom = text.split("\n").filter((line) => line.trim()).slice(-40).join("\n");
  const tail = bottom.split("\n").slice(-8).join("\n");
  const failed = tail.match(ANTIGRAVITY_ERROR);
  if (failed && ANTIGRAVITY_AUTH_ERROR.test(failed[1])) return { engine: "antigravity", step: "error", error: failed[1].replace(/\s+/g, " ").trim().slice(0, 300) };
  if (ANTIGRAVITY_LOGIN.test(tail)) {
    const cursor = tail.match(/^\s*>\s*(\d)\.\s/m);
    return { engine: "antigravity", step: "login", selected: cursor ? Number(cursor[1]) : 1 };
  }
  if (!ANTIGRAVITY_CODE.test(tail)) return null;
  const start = bottom.lastIndexOf("https://accounts.google.com");
  const end = start < 0 ? -1 : bottom.slice(start).search(/If you aren't|Then paste/);
  const url = start < 0 ? "" : bottom.slice(start, end < 0 ? undefined : start + end).replace(/\s+/g, "");
  return { engine: "antigravity", step: "code", ...(GOOGLE_SIGN_IN_URL.test(url) ? { url } : {}) };
}

// True while an engine's sign-in screen owns the keyboard or rejects turns until re-authenticated.
export function signInBlocking(pane, assistant) {
  if (assistant === "antigravity") {
    const setup = engineSetupPending(pane, assistant);
    return Boolean(setup && ["login", "code", "error"].includes(setup.step));
  }
  if (assistant === "claude" || assistant === "claude-design") {
    return ["expired", "login", "code"].includes(engineSetupPending(pane, assistant)?.step || "");
  }
  return false;
}

// Antigravity terms screen (recorded on agy): one data-use checkbox, then [Previous] [Done] on one row.
function termsState(text) {
  const box = text.match(/^\s*(>)?\s*\[([x ])\]/m);
  return { share: box ? box[2] === "x" : true, onBox: Boolean(box?.[1]) };
}

// Antigravity accepts the code alone or the full callback URL; a code copied out of the URL is still percent-encoded.
export function antigravitySignInKeys(setup, action, input = "") {
  if (setup?.engine !== "antigravity") return null;
  if (action === "back" && setup.step === "error") return [{ key: "Enter" }];
  // Theme: Enter keeps the highlighted scheme and moves on.
  if (action === "continue" && setup.step === "theme") return [{ key: "Enter" }];
  // Terms: the user's data-use choice is applied on the checkbox, then Down lands on [Previous] and Right on [Done].
  if (action === "accept" && setup.step === "terms") {
    const keys = setup.onBox === false ? [{ key: "Up" }] : [];
    if (typeof input === "boolean" && input !== setup.share) keys.push({ key: "Enter" });
    return [...keys, { key: "Down" }, { key: "Right" }, { key: "Enter" }];
  }
  // Option 1 is "Google OAuth": the cursor is brought back to it before confirming.
  if (action === "google" && setup.step === "login") return [...Array(Math.max(0, (setup.selected || 1) - 1)).fill({ key: "Up" }), { key: "Enter" }];
  if (action !== "code" || setup.step !== "code") return null;
  let code = String(input || "").trim();
  if (/^https?:\/\//i.test(code)) {
    try { code = new URL(code).searchParams.get("code") || ""; } catch { return null; }
  } else if (/%[0-9a-f]{2}/i.test(code)) {
    try { code = decodeURIComponent(code); } catch { return null; }
  }
  return /^[\w\-/.~]{8,600}$/.test(code) ? [{ literal: code }, { key: "Enter" }] : null;
}

// Keys sent for a Claude sign-in step; null if the screen does not match or the code is invalid.
export function claudeSignInKeys(setup, action, code = "") {
  if (setup?.engine !== "claude") return null;
  if (action === "subscription" && setup.step === "login") return [{ key: "Enter" }];
  if (action === "login" && setup.step === "expired") return [{ literal: "/login" }, { key: "Enter" }];
  const clean = String(code || "").trim();
  if (action === "code" && setup.step === "code" && CODE.test(clean)) return [{ literal: clean }, { key: "Enter" }];
  return null;
}
