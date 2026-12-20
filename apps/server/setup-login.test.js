// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LoginJobs, loginFailure, readLoginScreen } from "./setup-login.js";

const hasTmux = (() => { try { execFileSync("tmux", ["-V"], { stdio: "ignore" }); return true; } catch { return false; } })();

test("reads the sign-in link, the one-time code and the paste prompt from the screen", () => {
  const claude = readLoginScreen("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&state=abc.\n\nPaste code here if prompted > ");
  assert.equal(claude.url, "https://claude.ai/oauth/authorize?code=true&state=abc");
  assert.equal(claude.needsCode, true);
  assert.equal(claude.exitCode, null);
  const codex = readLoginScreen("\x1b[1mFollow these steps\x1b[0m\n1. Open https://auth.openai.com/codex/device\n2. Enter this one-time code (expires in 15 minutes)\n   7P0K-M9U50\n");
  assert.equal(codex.url, "https://auth.openai.com/codex/device");
  assert.equal(codex.userCode, "7P0K-M9U50");
  assert.equal(codex.needsCode, false);
  assert.equal(readLoginScreen("Error\n__NOYAU_LOGIN_EXIT__1\n").exitCode, 1);
});

test("turns a failure into a category, and only network trouble is retried on its own", () => {
  assert.deepEqual(loginFailure("Error: getaddrinfo ENOTFOUND auth.openai.com", 1).kind, "network");
  assert.equal(loginFailure("Error: getaddrinfo ENOTFOUND auth.openai.com", 1).transient, true);
  // Real Codex message (Rust) without network or behind a dead proxy.
  assert.equal(loginFailure("Error logging in: error sending request for url (https://auth.openai.com/api/accounts/deviceauth/usercode)", 1).kind, "network");
  assert.equal(loginFailure("sh: 1: codex: not found", 127).kind, "missing");
  assert.equal(loginFailure("Device code expired", 1).kind, "expired");
  assert.equal(loginFailure("OAuth error: invalid_grant", 1).kind, "refused");
  assert.equal(loginFailure("Login failed, see https://example.test/x", 1).detail, "Login failed, see …");
});

// Fake tmux: one screen per session, which the test evolves.
function fakeTmux() {
  const screens = new Map();
  const calls = [];
  const run = async (_bin, args) => {
    const [, , command, ...rest] = args;
    calls.push([command, ...rest]);
    if (command === "new-session") { screens.set(rest[2], ""); return { stdout: "" }; }
    if (command === "capture-pane") {
      const session = rest[rest.length - 1];
      if (!screens.has(session)) throw new Error("no session");
      return { stdout: screens.get(session) };
    }
    if (command === "kill-session") { screens.delete(rest[1]); return { stdout: "" }; }
    return { stdout: "" };
  };
  const current = () => [...screens.keys()].pop();
  return { run, calls, screens, show: (text) => screens.set(current(), text) };
}

test("waits, retries once after a network error, then reports a failure the user can retry", async () => {
  const tmux = fakeTmux();
  let clock = 0;
  const jobs = new LoginJobs({ run: tmux.run, now: () => clock, retryDelayMs: 1000 });
  let view = await jobs.start({ engine: "codex", account: "main", command: "codex login --device-auth", connected: () => false });
  assert.equal(view.state, "starting");
  tmux.show("Open https://auth.openai.com/codex/device\n  ABCD-EFGHI\n");
  view = await jobs.view("codex:main");
  assert.equal(view.state, "waiting");
  assert.equal(view.userCode, "ABCD-EFGHI");

  tmux.show("Error: getaddrinfo ENOTFOUND auth.openai.com\n__NOYAU_LOGIN_EXIT__1\n");
  view = await jobs.view("codex:main");
  assert.equal(view.state, "retrying");
  assert.equal(view.error.kind, "network");
  assert.equal(view.retryInMs, 1000);
  clock += 1000;
  view = await jobs.view("codex:main");
  assert.equal(view.attempt, 2);
  tmux.show("Error: getaddrinfo ENOTFOUND auth.openai.com\n__NOYAU_LOGIN_EXIT__1\n");
  view = await jobs.view("codex:main");
  assert.equal(view.state, "failed");
  assert.equal(view.error.kind, "network");
  assert.equal(tmux.screens.size, 0, "every hidden terminal is closed");
});

test("a finished sign-in is announced once, with its account", async () => {
  const tmux = fakeTmux();
  const jobs = new LoginJobs({ run: tmux.run, now: () => 0 });
  const announced = [];
  jobs.onConnected = (account) => announced.push(account);
  let signedIn = false;
  await jobs.start({ engine: "claude", account: "claude-1", command: "claude auth login", connected: () => signedIn });
  await jobs.view("claude:claude-1");
  assert.deepEqual(announced, []);
  signedIn = true;
  tmux.show("Signed in\n__NOYAU_LOGIN_EXIT__0\n");
  assert.equal((await jobs.view("claude:claude-1")).state, "connected");
  await jobs.view("claude:claude-1");
  assert.deepEqual(announced, [{ engine: "claude", account: "claude-1" }]);
});

test("passes a pasted code to the terminal and stops once the account is connected", async () => {
  const tmux = fakeTmux();
  let signedIn = false;
  let clock = 0;
  const jobs = new LoginJobs({ run: tmux.run, now: () => clock });
  await jobs.start({ engine: "claude", account: "work", command: "claude auth login", connected: () => signedIn });
  tmux.show("visit:\nhttps://claude.ai/oauth/authorize?x=1\nPaste code here if prompted > ");
  clock += 5000;
  assert.equal((await jobs.view("claude:work")).needsCode, true);
  await assert.rejects(jobs.input("claude", "work", { code: "abc; rm -rf ~" }), /Invalid code/);
  await assert.rejects(jobs.input("claude", "work", { key: "C-c" }), /Key not allowed/);
  signedIn = true;
  const view = await jobs.input("claude", "work", { code: "AbC-123_x#state.9" });
  assert.equal(view.state, "connected");
  assert.ok(tmux.calls.some(([command, ...rest]) => command === "send-keys" && rest.includes("-l") && rest.at(-1) === "AbC-123_x#state.9"));
  assert.equal(tmux.screens.size, 0);
  await assert.rejects(jobs.input("claude", "work", { code: "again123" }), /No sign-in is in progress/);
});

test("gives up after the time limit", async () => {
  const tmux = fakeTmux();
  let clock = 0;
  const jobs = new LoginJobs({ run: tmux.run, now: () => clock, timeoutMs: 60_000 });
  await jobs.start({ engine: "gemini", account: "main", command: "gemini", connected: () => false });
  clock = 61_000;
  const view = await jobs.view("gemini:main");
  assert.equal(view.state, "failed");
  assert.equal(view.error.kind, "timeout");
});

test("real hidden terminal: a sign-in that cannot reach the network is retried, then fails clearly", { skip: !hasTmux && "tmux missing", timeout: 30_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-login-"));
  const socket = `noyau-login-test-${process.pid}`;
  const jobs = new LoginJobs({ socket, retryDelayMs: 200 });
  try {
    const script = path.join(dir, "fake-engine");
    await fs.writeFile(script, "#!/bin/sh\necho 'Starting sign-in'\necho 'Error: getaddrinfo ENOTFOUND auth.example.test' >&2\nexit 1\n", { mode: 0o755 });
    let view = await jobs.start({ engine: "codex", account: "main", command: `'${script}' login`, connected: () => false });
    const deadline = Date.now() + 20_000;
    while (view.state !== "failed" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      view = await jobs.view("codex:main");
    }
    assert.equal(view.state, "failed");
    assert.equal(view.attempt, 2, "retried once on its own");
    assert.equal(view.error.kind, "network");
  } finally {
    await jobs.stopAll();
    try { execFileSync("tmux", ["-L", socket, "kill-server"], { stdio: "ignore" }); } catch { /* already closed */ }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
