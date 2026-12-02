// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { engineSetupPending } from "./engine-setup.js";

test("accueil d'Antigravity signalé, jamais confondu avec une conversation", () => {
  assert.deepEqual(engineSetupPending("Welcome to Antigravity CLI!\nChoose your color scheme:\n  > terminal\n    [Next]\n  ↑/↓ Navigate · enter Confirm", "antigravity"), { engine: "antigravity", step: "theme" });
  assert.deepEqual(engineSetupPending("Terms of Service & Data Use\n  > [x] Yes, I agree\n    [Previous]      [Done]\n  ↑/↓ Navigate · enter Toggle", "antigravity"), { engine: "antigravity", step: "terms" });
  assert.equal(engineSetupPending("Terms of Service & Data Use · enter Toggle", "claude"), null);
  assert.equal(engineSetupPending("> Lis src/prix.js", "antigravity"), null);
});

test("connexion Claude : choix du mode puis adresse recollée et code borné", async () => {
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
