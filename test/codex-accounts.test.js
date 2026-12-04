// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CodexAccounts, parseCodexLoginStatus } from "../apps/server/codex-accounts.js";
import { registerCodexAccountRoutes } from "../apps/server/codex-account-routes.js";
import { TmuxController } from "../apps/server/tmux.js";

const memoryStore = (initial = {}) => { const data = new Map(Object.entries(initial)); return { get: (id) => data.get(id), set: async (id, value) => { data.set(id, value); }, remove: async (id) => data.delete(id), all: () => Object.fromEntries(data) }; };

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-accounts-"));
  const shared = path.join(root, "codex");
  await fs.mkdir(path.join(shared, "sessions"), { recursive: true });
  for (const name of ["auth.json", "config.toml", "state_5.sqlite"]) await fs.writeFile(path.join(shared, name), "{\"x\":1}");
  const calls = [];
  const run = async (binary, args, options) => { calls.push({ args, home: options.env.CODEX_HOME }); return { stdout: "Logged in using ChatGPT\n", stderr: "" }; };
  const accounts = new CodexAccounts({ store: memoryStore(), root: path.join(root, "accounts"), sharedHome: shared, binary: () => "/bin/codex", run });
  return { root, shared, accounts, calls };
}

test("parseCodexLoginStatus", () => {
  assert.deepEqual(parseCodexLoginStatus("Logged in using ChatGPT"), { connected: true, method: "ChatGPT" });
  assert.deepEqual(parseCodexLoginStatus("Logged in using an API key - sk-***"), { connected: true, method: "API key" });
  assert.deepEqual(parseCodexLoginStatus("WARNING: …\nNot logged in"), { connected: false, method: null });
  assert.deepEqual(parseCodexLoginStatus(""), { connected: false, method: null });
});

test("Codex account: shared conversations, separate credentials, state read with its CODEX_HOME", async () => {
  const { shared, accounts, calls } = await setup();
  const account = await accounts.add("Pro");
  const home = accounts.homeFor(account.id);
  assert.equal((await fs.stat(home)).mode & 0o777, 0o700);
  assert.equal(await fs.readlink(path.join(home, "sessions")), path.join(shared, "sessions"));
  assert.equal(await fs.readlink(path.join(home, "config.toml")), path.join(shared, "config.toml"));
  await assert.rejects(fs.lstat(path.join(home, "auth.json")), { code: "ENOENT" });
  assert.match(accounts.loginCommand(account.id), /^CODEX_HOME='.*codex-[a-f0-9]{24}' codex login --device-auth$/);

  // No auth.json: not signed in, without launching Codex.
  assert.deepEqual(await accounts.inspect(account.id), { connected: false, method: null });
  assert.equal(calls.length, 0);
  await fs.writeFile(path.join(home, "auth.json"), "{\"tokens\":{}}");
  assert.deepEqual(await accounts.inspect(account.id), { connected: true, method: "ChatGPT" });
  assert.deepEqual(calls[0], { args: ["login", "status"], home });

  // An entry added later to ~/.codex is linked on the next preparation; an account file is never replaced.
  await fs.writeFile(path.join(shared, "history.jsonl"), "");
  await accounts.prepare(account.id);
  assert.equal(await fs.readlink(path.join(home, "history.jsonl")), path.join(shared, "history.jsonl"));
  assert.equal(await fs.readFile(path.join(home, "auth.json"), "utf8"), "{\"tokens\":{}}");

  await assert.rejects(accounts.remove(account.id, { a: { codexAccountId: account.id } }), /used by an agent/);
  await accounts.remove(account.id, {});
  assert.deepEqual(accounts.list(), []);
  await assert.rejects(accounts.add(" "), /Invalid account name/);
});

test("tmux launches Codex with the account's CODEX_HOME, and falls back to ~/.codex if the account is gone", async () => {
  const tmux = new TmuxController({ store: memoryStore(), workspaceRoot: os.tmpdir() });
  const prepared = [];
  tmux.codexHomeForAccount = (id) => { if (id !== "codex-aaaaaaaaaaaaaaaaaaaaaaaa") throw new Error("Compte Codex introuvable."); return "/home/x/codex-a"; };
  tmux.prepareCodexAccount = async (id) => { prepared.push(id); };
  assert.deepEqual(await tmux.launchEnvironment("codex", null, "codex-aaaaaaaaaaaaaaaaaaaaaaaa"), ["env", "CODEX_HOME=/home/x/codex-a"]);
  assert.deepEqual(prepared, ["codex-aaaaaaaaaaaaaaaaaaaaaaaa"]);
  assert.deepEqual(await tmux.launchEnvironment("codex", null, "codex-bbbbbbbbbbbbbbbbbbbbbbbb"), []);
  assert.deepEqual(await tmux.launchEnvironment("codex", null, null), []);
  assert.deepEqual(await tmux.launchEnvironment("claude", null, "codex-aaaaaaaaaaaaaaaaaaaaaaaa"), []);
});

test("routes: list with quota, account switch of a Codex agent and restart", async () => {
  const { accounts } = await setup();
  const account = await accounts.add("Pro");
  await fs.writeFile(path.join(accounts.homeFor(account.id), "auth.json"), "{\"tokens\":{}}");
  const store = memoryStore({ "noyau-1": { assistant: "codex", threadId: "t1" }, "noyau-2": { assistant: "claude" } });
  const relaunched = [];
  const { default: express } = await import("express");
  const app = express();
  app.use(express.json());
  app.use((request, response, next) => { request.profile = { id: request.get("x-profile") || "main" }; next(); });
  let limitsEnv = null;
  registerCodexAccountRoutes(app, {
    codexAccounts: accounts, store, tmux: { list: async () => [{ id: "noyau-1" }, { id: "noyau-2" }] },
    isPrimary: (request) => request.profile.id === "main", sessionOwned: () => true,
    relaunchAgent: async (id) => { relaunched.push([id, store.get(id).codexAccountId]); return { resumed: true }; },
    codexBinary: () => "/bin/codex",
    readLimits: async (binary, { env }) => { limitsEnv = env.CODEX_HOME; return [{ label: "5 h", remainingPercent: 80, resetsAt: null, windowMinutes: 300 }]; },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (url, method = "GET", body, profile = "main") => fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", "x-profile": profile }, body: body && JSON.stringify(body) });
  try {
    assert.equal((await send("/api/codex-accounts", "GET", null, "autre")).status, 403);
    let list = await (await send("/api/codex-accounts")).json();
    assert.equal(list.accounts[0].connected, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    list = await (await send("/api/codex-accounts")).json();
    assert.equal(list.accounts[0].quota[0].remainingPercent, 80);
    assert.equal(limitsEnv, accounts.homeFor(account.id));

    assert.equal((await send("/api/sessions/noyau-2/codex-account")).status, 404);
    assert.equal((await send("/api/sessions/noyau-1/codex-account", "POST", { accountId: "codex-ffffffffffffffffffffffff" })).status, 404);
    const switched = await (await send("/api/sessions/noyau-1/codex-account", "POST", { accountId: account.id })).json();
    assert.equal(switched.resumed, true);
    assert.deepEqual(relaunched, [["noyau-1", account.id]]);
    assert.equal((await (await send("/api/sessions/noyau-1/codex-account")).json()).current, account.id);
    assert.equal((await send(`/api/codex-accounts/${account.id}`, "DELETE")).status, 400);
    await send("/api/sessions/noyau-1/codex-account", "POST", { accountId: null });
    assert.deepEqual(relaunched[1], ["noyau-1", null]);
    assert.equal((await send(`/api/codex-accounts/${account.id}`, "DELETE")).status, 200);
  } finally { server.close(); }
});
