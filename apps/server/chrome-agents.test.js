// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CLAUDE_IN_CHROME_URL, claudeAccountChrome, codexBrowserServer, configureCodexChrome, engineChromeStatus } from "./chrome-agents.js";

test("each installed engine says whether it can drive Chrome, with the one-click fix when it cannot", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chrome-agents-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const config = path.join(dir, "config.toml");
  await fs.writeFile(config, 'model = "gpt"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n');
  const before = await engineChromeStatus({ installed: { claude: true, codex: true }, claudeChrome: false, codexConfigFile: config });
  assert.deepEqual(before.map((engine) => [engine.id, engine.ready, engine.action?.kind]), [["claude", false, "link"], ["codex", false, "configure"]]);
  assert.equal(before[0].action.url, CLAUDE_IN_CHROME_URL);

  assert.deepEqual(await configureCodexChrome(config), { added: true });
  assert.deepEqual(await configureCodexChrome(config), { added: false }, "never twice");
  const text = await fs.readFile(config, "utf8");
  assert.match(text, /^\[mcp_servers\.github\]/m, "the existing config is kept");
  assert.equal(codexBrowserServer(text).name, "chrome-devtools");
  const after = await engineChromeStatus({ installed: { claude: true, codex: true, antigravity: true }, claudeChrome: true, codexConfigFile: config });
  assert.deepEqual(after.map((engine) => [engine.id, engine.ready, engine.action]), [["claude", true, null], ["codex", true, null], ["antigravity", true, null]]);
  assert.equal(codexBrowserServer('[mcp_servers.pw]\ncommand = "npx"\nargs = ["@playwright/mcp"]\n').name, "pw", "any browser server counts");
  assert.equal(codexBrowserServer("not = [toml"), null);
});

test("Claude is ready only when one of its accounts can use Claude in Chrome, and each account says why it cannot", async () => {
  const checkedAt = "2026-12-25T10:00:00Z";
  assert.equal(claudeAccountChrome({ connected: true, checkedAt }, false), "ready");
  assert.equal(claudeAccountChrome({ connected: true, checkedAt }, true), "longSignIn");
  assert.equal(claudeAccountChrome({ connected: true, checkedAt, router: { preset: "x" } }, false), "provider");
  assert.equal(claudeAccountChrome({ connected: false, checkedAt }, false), "signedOut");
  assert.equal(claudeAccountChrome({ connected: false, checkedAt: null }, false), "ready", "not checked yet");
  const claude = async (...states) => (await engineChromeStatus({ installed: { claude: true }, claudeAccounts: states.map((chrome, index) => ({ id: `a${index}`, name: `A${index}`, chrome })), codexConfigFile: "/nowhere" }))[0];
  assert.equal((await claude("longSignIn", "provider")).ready, false);
  assert.equal((await claude("longSignIn", "ready")).ready, true);
  assert.equal((await claude()).ready, true, "no account to name: as before");
  assert.deepEqual((await claude("longSignIn")).accounts, [{ id: "a0", name: "A0", chrome: "longSignIn" }]);
});
