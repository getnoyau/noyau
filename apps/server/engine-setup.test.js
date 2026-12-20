// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { engineSetupPending } from "./engine-setup.js";

test("Antigravity welcome flagged, never mistaken for a conversation", () => {
  assert.deepEqual(engineSetupPending("Welcome to Antigravity CLI!\nChoose your color scheme:\n  > terminal\n    [Next]\n  ↑/↓ Navigate · enter Confirm", "antigravity"), { engine: "antigravity", step: "theme" });
  assert.deepEqual(engineSetupPending("Terms of Service & Data Use\n  > [x] Yes, I agree\n    [Previous]      [Done]\n  ↑/↓ Navigate · enter Toggle", "antigravity"), { engine: "antigravity", step: "terms", share: true, onBox: true });
  assert.equal(engineSetupPending("Terms of Service & Data Use · enter Toggle", "claude"), null);
  assert.equal(engineSetupPending("> Lis src/prix.js", "antigravity"), null);
});

test("Claude sign-in: mode choice then rejoined URL and bounded code", async () => {
  const { claudeSignInKeys } = await import("./engine-setup.js");
  const login = " Select login method:\n ❯ 1. Claude account with subscription · Individual, Team, or Enterprise\n   2. Anthropic Console account · API usage billing";
  assert.deepEqual(engineSetupPending(login, "claude"), { engine: "claude", step: "login" });
  assert.deepEqual(engineSetupPending(login, "claude-design"), { engine: "claude", step: "login" });
  assert.equal(engineSetupPending(login, "codex"), null);
  const code = " Browser didn't open? Use the URL below to sign in (c to copy)\nhttps://claude.ai/oauth/authorize?code=true&client_id=ab\ncd&state=x_y\n Paste code here if prompted\n ╭──╮";
  assert.deepEqual(engineSetupPending(code, "claude"), { engine: "claude", step: "code", url: "https://claude.ai/oauth/authorize?code=true&client_id=abcd&state=x_y" });
  assert.deepEqual(engineSetupPending(code.replace("https://claude.ai", "https://evil.example"), "claude"), { engine: "claude", step: "code" });
  assert.deepEqual(claudeSignInKeys({ engine: "claude", step: "login" }, "subscription"), [{ key: "Enter" }]);
  assert.deepEqual(claudeSignInKeys({ engine: "claude", step: "code" }, "code", " abcDEF12#xyz_-9 "), [{ literal: "abcDEF12#xyz_-9" }, { key: "Enter" }]);
  assert.equal(claudeSignInKeys({ engine: "claude", step: "code" }, "code", "abc; rm -rf ~"), null);
  assert.equal(claudeSignInKeys({ engine: "claude", step: "login" }, "code", "abcdefgh12"), null);
  assert.equal(claudeSignInKeys({ engine: "antigravity", step: "terms" }, "subscription"), null);
});

test("Claude expired in-memory token screen is flagged and blocks until recovered", async () => {
  const { claudeSignInKeys, signInBlocking } = await import("./engine-setup.js");
  const expired = "> Il reste quoi à faire du coup?\n  └ 4 skills available\n\n:: Login expired · Please run /login\n\n> Once fixed, resend your message\n  ▸▸ bypass permissions on";
  assert.deepEqual(engineSetupPending(expired, "claude"), { engine: "claude", step: "expired", refused: true });
  assert.equal(signInBlocking(expired, "claude"), true);
  assert.deepEqual(engineSetupPending("❯ hello\n  ⎿  OAuth token revoked · Please run /login\n❯ ", "claude"), { engine: "claude", step: "expired", refused: true });
  const menu = "⏺ Login expired · Please run /login\n❯ /login\n Select login method:\n ❯ 1. Claude account with subscription · Pro, Max\n   2. Anthropic Console account\n Esc to cancel";
  assert.deepEqual(engineSetupPending(menu, "claude"), { engine: "claude", step: "login", refused: true });
  assert.equal(signInBlocking(menu, "claude"), true, "nothing may be typed into the menu");
  assert.equal(engineSetupPending(`${menu.replace("Login expired", "Done")}\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)`, "claude"), null, "a quoted menu above the input line");
  assert.equal(signInBlocking(expired, "codex"), false);
  assert.deepEqual(claudeSignInKeys({ engine: "claude", step: "expired" }, "login"), [{ literal: "/login" }, { key: "Enter" }]);
  assert.equal(engineSetupPending(`${expired}\n${"normal reply line\n".repeat(14)}`, "claude"), null);
});

test("Antigravity Google sign-in: rejoined URL, code from URL, failed exchange, input blocked", async () => {
  const { antigravitySignInKeys, signInBlocking } = await import("./engine-setup.js");
  const screen = "Your browser should open automatically. If not:\n\nhttps://accounts.google.com/o/oauth2/auth?access\n_type=offline&client_id=10-x.apps&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=D4\n\nIf you aren't automatically redirected, paste the authorization code below:\n\nauthorization code...\n\n shift+up/down Navigate";
  const setup = engineSetupPending(screen, "antigravity");
  assert.deepEqual(setup, { engine: "antigravity", step: "code", url: "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=10-x.apps&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=D4" });
  assert.equal(signInBlocking(screen, "antigravity"), true);
  assert.equal(signInBlocking(screen, "claude"), false);
  assert.equal(engineSetupPending(`${screen}\n> I quoted the sign-in screen above\n${"line\n".repeat(10)}`, "antigravity"), null);
  assert.deepEqual(antigravitySignInKeys(setup, "code", " 4/0AbCdEf_gh-123 "), [{ literal: "4/0AbCdEf_gh-123" }, { key: "Enter" }]);
  assert.deepEqual(antigravitySignInKeys(setup, "code", "4%2F0AbCdEf_gh"), [{ literal: "4/0AbCdEf_gh" }, { key: "Enter" }]);
  assert.deepEqual(antigravitySignInKeys(setup, "code", "https://antigravity.google/oauth-callback?state=x&code=4%2F0AbCdEf_gh&scope=y"), [{ literal: "4/0AbCdEf_gh" }, { key: "Enter" }]);
  assert.equal(antigravitySignInKeys(setup, "code", "abc; rm -rf ~"), null);
  const failed = "Got an error: token exchange failed: oauth2: \"invalid_grant\" \"Malformed auth code.\"\n\nPress any key to go back.\n\n shift+up/down Navigate";
  const error = engineSetupPending(failed, "antigravity");
  assert.equal(error.step, "error");
  assert.match(error.error, /Malformed auth code/);
  assert.deepEqual(antigravitySignInKeys(error, "back"), [{ key: "Enter" }]);
  assert.equal(antigravitySignInKeys(error, "code", "4/0AbCdEf_gh"), null);
});

test("Antigravity login menu: Google OAuth picked from any cursor position", async () => {
  const { antigravitySignInKeys, signInBlocking } = await import("./engine-setup.js");
  const menu = " Welcome to the Antigravity CLI. You are currently not signed in.\n Select login method:\n > 1. Google OAuth\n   2. Use a Google Cloud project\n   ↑/↓ Navigate · enter Select";
  assert.deepEqual(engineSetupPending(menu, "antigravity"), { engine: "antigravity", step: "login", selected: 1 });
  assert.equal(signInBlocking(menu, "antigravity"), true);
  assert.deepEqual(antigravitySignInKeys({ engine: "antigravity", step: "login", selected: 1 }, "google"), [{ key: "Enter" }]);
  const second = menu.replace(" > 1.", "   1.").replace("   2. Use", " > 2. Use");
  const setup = engineSetupPending(second, "antigravity");
  assert.equal(setup.selected, 2);
  assert.deepEqual(antigravitySignInKeys(setup, "google"), [{ key: "Up" }, { key: "Enter" }]);
});

test("Antigravity first run from buttons: theme, then terms with the user's data-use choice", async () => {
  const { antigravitySignInKeys } = await import("./engine-setup.js");
  const theme = engineSetupPending("Welcome to Antigravity CLI!\nChoose your color scheme:\n  > terminal\n    [Next]\n  ↑/↓ Navigate · enter Confirm", "antigravity");
  assert.deepEqual(antigravitySignInKeys(theme, "continue"), [{ key: "Enter" }]);
  const onBox = engineSetupPending("Terms of Service & Data Use\n  > [x] Yes, I agree\n    [Previous]      [Done]\n  ↑/↓ Navigate · enter Toggle", "antigravity");
  const done = [{ key: "Down" }, { key: "Right" }, { key: "Enter" }];
  assert.deepEqual(antigravitySignInKeys(onBox, "accept", true), done);
  assert.deepEqual(antigravitySignInKeys(onBox, "accept", false), [{ key: "Enter" }, ...done]);
  const onButtons = engineSetupPending("Terms of Service & Data Use\n    [ ] Yes, I agree\n  >  Previous       [Done]\n  ↑/↓ Navigate · enter Toggle", "antigravity");
  assert.deepEqual(onButtons, { engine: "antigravity", step: "terms", share: false, onBox: false });
  assert.deepEqual(antigravitySignInKeys(onButtons, "accept", false), [{ key: "Up" }, ...done]);
  assert.equal(antigravitySignInKeys(onBox, "continue"), null);
  assert.equal(antigravitySignInKeys(theme, "accept", true), null);
});
