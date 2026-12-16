// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { registerSetupAccountRoutes } from "./setup-accounts.js";

async function serve(t, { primary = true } = {}) {
  const added = [];
  const accounts = [{ id: "main", name: "Primary account", main: true }];
  const signedIn = new Set(["claude:main"]);
  const started = [];
  const logins = {
    available: true,
    jobs: new Map(),
    key: (engine, account) => `${engine}:${account}`,
    async view(key) { return this.jobs.get(key) || null; },
    async start(job) { started.push(job); const view = { engine: job.engine, account: job.account, state: "waiting", url: "https://example.test/device", userCode: "ABCD-1234" }; this.jobs.set(`${job.engine}:${job.account}`, view); return view; },
    async cancel(engine, account) { this.jobs.delete(`${engine}:${account}`); },
    async input() { return { state: "connected" }; },
  };
  const app = express();
  app.use(express.json());
  registerSetupAccountRoutes(app, {
    isPrimary: () => primary,
    logins,
    adapters: {
      claude: {
        multi: true,
        list: async () => [...accounts, ...added],
        connected: async (id) => ({ connected: signedIn.has(`claude:${id}`), plan: id === "main" ? "Pro" : null }),
        loginCommand: async (id, { keepChrome } = {}) => `claude-login ${id}${keepChrome ? " ordinary" : ""}`,
        add: async (name) => { if (!name) throw new Error("Nom requis."); const account = { id: `acc-${added.length + 1}`, name }; added.push(account); return account; },
        remove: async (id) => { added.splice(added.findIndex((item) => item.id === id), 1); },
      },
      gemini: { multi: false, list: async () => accounts, connected: async () => false, loginCommand: async () => null },
    },
    engines: async () => [
      { id: "claude", label: "Claude Code", installed: true, version: "2.0.0" },
      { id: "gemini", label: "Gemini CLI", installed: true, version: "1.0.0" },
      { id: "codex", label: "Codex", installed: false, version: null },
    ],
  });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const response = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  return { call, started };
}

test("lists every engine with its accounts and their state", async (t) => {
  const { call } = await serve(t);
  const { status, data } = await call("GET", "/api/setup/accounts");
  assert.equal(status, 200);
  const [claude, gemini, codex] = data.engines;
  assert.deepEqual(claude.accounts, [{ id: "main", name: "Primary account", main: true, connected: true, plan: "Pro", login: null }]);
  assert.equal(claude.multi, true);
  assert.equal(claude.guided, true);
  assert.equal(gemini.guided, false, "no guided sign-in without a command");
  assert.deepEqual(codex.accounts, [], "an engine that is not installed has no account yet");
});

test("adds a second account, starts and cancels its guided sign-in, then removes it", async (t) => {
  const { call, started } = await serve(t);
  assert.equal((await call("POST", "/api/setup/accounts/claude", {})).status, 400);
  const { data: { account } } = await call("POST", "/api/setup/accounts/claude", { name: "Travail" });
  assert.equal(account.name, "Travail");
  const begin = await call("POST", `/api/setup/accounts/claude/${account.id}/login`);
  assert.equal(begin.status, 202);
  assert.equal(begin.data.login.userCode, "ABCD-1234");
  assert.equal(started[0].command, `claude-login ${account.id}`);
  await call("POST", `/api/setup/accounts/claude/${account.id}/login`, { keepChrome: true });
  assert.equal(started[1].command, `claude-login ${account.id} ordinary`);
  const listed = (await call("GET", "/api/setup/accounts")).data.engines[0].accounts[1];
  assert.equal(listed.login.state, "waiting");
  assert.equal((await call("DELETE", `/api/setup/accounts/claude/${account.id}/login`)).status, 200);
  assert.equal((await call("GET", `/api/setup/accounts/claude/${account.id}/login`)).status, 404);
  assert.equal((await call("DELETE", `/api/setup/accounts/claude/${account.id}`)).status, 200);
  assert.equal((await call("DELETE", "/api/setup/accounts/claude/main")).status, 409, "the main account stays");
});

test("refuses unknown engines, single-account engines and other profiles", async (t) => {
  const { call } = await serve(t);
  assert.equal((await call("GET", "/api/setup/accounts/nope/main/login")).status, 404);
  assert.equal((await call("POST", "/api/setup/accounts/gemini", { name: "x" })).status, 409);
  assert.equal((await call("POST", "/api/setup/accounts/gemini/main/login")).status, 409);
  assert.equal((await call("POST", "/api/setup/accounts/claude/ghost/login")).status, 404);
  const other = await serve(t, { primary: false });
  assert.equal((await other.call("GET", "/api/setup/accounts")).status, 403);
});
