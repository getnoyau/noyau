// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController } from "./tmux.js";

async function setup(shared) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hooks-"));
  const previous = process.env.HOME;
  process.env.HOME = dir;
  await fs.mkdir(path.join(dir, ".claude"), { recursive: true });
  if (shared) await fs.writeFile(path.join(dir, ".claude", "settings.json"), JSON.stringify(shared));
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: dir, agentSettingsRoot: path.join(dir, "agent-settings") });
  return { tmux, restore: () => { process.env.HOME = previous; return fs.rm(dir, { recursive: true, force: true }); } };
}

test("new install: the default Claude account gets the Noyau hooks and the status line", async () => {
  const { tmux, restore } = await setup({ theme: "dark" });
  try {
    const args = await tmux.agentSettingsArgs("agent-1", null);
    assert.equal(args[0], "--settings");
    const settings = JSON.parse(await fs.readFile(args[1], "utf8"));
    for (const event of ["SessionStart", "Stop", "Notification"]) assert.match(settings.hooks[event][0].hooks[0].command, /notify-hook\.js' claude$/);
    assert.match(settings.hooks.UserPromptSubmit[0].hooks[0].command, /todo-track-hook\.js/);
    assert.match(settings.statusLine.command, /^\/bin\/bash .*claude-statusline\.sh/);
  } finally { await restore(); }
});

test("an agent on a named account reports its quota on a machine without ~/.claude/settings.json; a status line of one's own is kept", async () => {
  for (const [shared, expected] of [[null, /^\/bin\/bash .*claude-statusline\.sh/], [{ statusLine: { type: "command", command: "mine" } }, /^mine$/]]) {
    const { tmux, restore } = await setup(shared);
    try {
      const settings = JSON.parse(await fs.readFile((await tmux.agentSettingsArgs("agent-1", "claude-0123456789abcdef01234567"))[1], "utf8"));
      assert.match(settings.statusLine.command, expected);
    } finally { await restore(); }
  }
});

test("hooks already in ~/.claude/settings.json: nothing is added twice", async () => {
  const notify = { hooks: [{ type: "command", command: "/usr/bin/node /srv/noyau/server/notify-hook.js claude" }] };
  const { tmux, restore } = await setup({ hooks: { SessionStart: [notify], Stop: [notify], Notification: [notify], UserPromptSubmit: [{ hooks: [{ type: "command", command: "node /srv/noyau/server/todo-track-hook.js" }] }] }, statusLine: { type: "command", command: "x" } });
  try { assert.deepEqual(await tmux.agentSettingsArgs("agent-2", null), []); }
  finally { await restore(); }
});

test("a Claude agent is launched with the desktop tools only where the owner allowed the screen, even before its record exists", async () => {
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: os.tmpdir() });
  const launch = (projectId) => tmux.claudeLaunchArgs("noyau-agent-new", { assistant: "claude", mode: "supervised", agent: { projectId, profileId: "owner" } });
  const desktopTools = (args) => args.filter((arg) => arg.startsWith("--mcp-config="));
  assert.deepEqual(desktopTools(await launch("shop")), []);
  tmux.screenControlEnabled = (_id, launching) => launching.projectId === "shop";
  assert.deepEqual(desktopTools(await launch("blog")), []);
  const [config] = desktopTools(await launch("shop"));
  assert.match(JSON.parse(config.slice("--mcp-config=".length)).mcpServers["noyau-desktop"].args[0], /noyau-desktop-mcp\.mjs$/);
});

test("computer control replaces Claude in Chrome: at each launch, only for an agent that uses it, profile not loaded either", async (t) => {
  const { tmux, restore } = await setup();
  const previous = process.env.NOYAU_CLAUDE_CHROME;
  t.after(async () => { if (previous === undefined) delete process.env.NOYAU_CLAUDE_CHROME; else process.env.NOYAU_CLAUDE_CHROME = previous; await restore(); });
  delete process.env.NOYAU_CLAUDE_CHROME;
  const loaded = [];
  tmux.ensureChromeForAccount = async (accountId) => { loaded.push(accountId); };
  tmux.replacesChrome = (_id, launching) => launching?.projectId === "shop";
  const chrome = async (projectId) => (await tmux.claudeLaunchArgs("noyau-agent-new", { assistant: "claude", accountId: "work", mode: "supervised", agent: { projectId, profileId: "owner" } })).filter((arg) => /chrome/.test(arg));
  assert.deepEqual(await chrome("shop"), ["--no-chrome"]);
  assert.deepEqual(loaded, []);
  assert.deepEqual(await chrome("blog"), ["--chrome"]);
  assert.deepEqual(loaded, ["work"]);
  process.env.NOYAU_CLAUDE_CHROME = "0";
  assert.deepEqual([await chrome("shop"), await chrome("blog")], [["--no-chrome"], []]);
});

test("Claude in Chrome is asked for on an account signed in the usual way, not on one with a long-lived token", async (t) => {
  const { tmux, restore } = await setup();
  const previous = process.env.NOYAU_CLAUDE_CHROME;
  t.after(async () => { if (previous === undefined) delete process.env.NOYAU_CLAUDE_CHROME; else process.env.NOYAU_CLAUDE_CHROME = previous; await restore(); });
  delete process.env.NOYAU_CLAUDE_CHROME;
  const loaded = [];
  tmux.ensureChromeForAccount = async (accountId) => { loaded.push(accountId); };
  tmux.lacksChrome = async (accountId) => accountId === "token";
  const chrome = async (accountId) => (await tmux.claudeLaunchArgs("noyau-agent-new", { assistant: "claude", accountId, mode: "supervised", agent: { projectId: "shop", profileId: "owner" } })).filter((arg) => /chrome/.test(arg));
  assert.deepEqual([await chrome("token"), await chrome("login"), await chrome(null)], [[], ["--chrome"], ["--chrome"]]);
  assert.deepEqual(loaded, ["login"], "no Chrome profile opened for nothing");
  tmux.replacesChrome = () => true;
  assert.deepEqual([await chrome("token"), await chrome("login")], [["--no-chrome"], ["--no-chrome"]]);
});
