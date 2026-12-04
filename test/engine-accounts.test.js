// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ACCOUNT_SPECS, EngineAccounts, effectivePlan, engineOfAccount, manualPlan, planChoices, supportsAccounts, validManualPlan } from "../apps/server/engine-accounts.js";
import { registerEngineAccountRoutes } from "../apps/server/engine-account-routes.js";
import { TmuxController } from "../apps/server/tmux.js";

const memoryStore = (initial = {}) => { const data = new Map(Object.entries(initial)); return { get: (id) => data.get(id), set: async (id, value) => { data.set(id, value); }, remove: async (id) => data.delete(id), all: () => Object.fromEntries(data) }; };
const signIn = async (accounts, id, engine) => {
  const file = path.join(accounts.directory(id), ACCOUNT_SPECS[engine].credentials[0]);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{\"signed\":true}");
};

test("plans: manual choices per engine, the detected offer always wins", () => {
  assert.deepEqual(planChoices("antigravity").map((plan) => plan.label), ["Gratuit", "Google AI Pro", "Google AI Ultra", "Workspace / Code Assist Standard", "Enterprise"]);
  assert.deepEqual(planChoices("gemini"), planChoices("antigravity"));
  assert.ok(planChoices("opencode").length > 0);
  assert.deepEqual(manualPlan("antigravity", "google_ai_ultra"), { id: "google_ai_ultra", label: "Google AI Ultra", manual: true });
  assert.equal(manualPlan("antigravity", "max_20x"), null);
  assert.equal(validManualPlan("antigravity", null), true);
  assert.equal(validManualPlan("antigravity", "nope"), false);
  const detected = { id: "pro", label: "Pro" };
  assert.equal(effectivePlan(detected, "antigravity", "google_ai_ultra"), detected);
  assert.equal(effectivePlan(null, "antigravity", "google_ai_pro").manual, true);
  assert.equal(effectivePlan(null, "antigravity", null), null);
});

test("engine accounts: private folder, owner, name, offer, removal refused while in use", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-engine-accounts-"));
  try {
    const accounts = new EngineAccounts({ store: memoryStore(), root });
    assert.equal(supportsAccounts("claude"), false);
    await assert.rejects(accounts.add({ engine: "claude", name: "X", profileId: "main" }), /does not support multiple accounts/);
    await assert.rejects(accounts.add({ engine: "gemini", name: " ", profileId: "main" }), /Invalid account name/);
    const account = await accounts.add({ engine: "gemini", name: "Travail", profileId: "main" });
    assert.equal(engineOfAccount(account.id), "gemini");
    assert.equal((await fs.stat(accounts.directory(account.id))).mode & 0o777, 0o700);
    const other = await accounts.add({ engine: "antigravity", name: "Perso", profileId: "member" });
    assert.deepEqual(accounts.list({ profileId: "main", primaryProfileId: "main" }).map((item) => item.id), [account.id]);
    assert.deepEqual(accounts.list({ profileId: "member", primaryProfileId: "main" }).map((item) => item.id), [other.id]);
    assert.equal(accounts.owned(other.id, "main", "main"), null);

    assert.equal(await accounts.connected(account.id), false);
    await signIn(accounts, account.id, "gemini");
    assert.equal(await accounts.connected(account.id), true);
    const env = accounts.environment(account.id);
    assert.ok(Object.values(env).some((value) => String(value).startsWith(accounts.directory(account.id))));

    await accounts.update(account.id, { name: "Pro", manualPlan: "google_ai_pro" });
    assert.equal(accounts.get(account.id).manualPlan, "google_ai_pro");
    await assert.rejects(accounts.update(account.id, { manualPlan: "max_5x" }), /Unknown plan for this engine/);
    await accounts.update(account.id, { manualPlan: null });
    assert.equal(accounts.get(account.id).manualPlan, undefined);

    await assert.rejects(accounts.remove(account.id, { a: { engineAccountId: account.id } }), /used by an agent/);
    await accounts.remove(account.id, {});
    assert.equal(accounts.get(account.id), null);
    assert.equal(accounts.environment(account.id), null);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("tmux launches the engine with the account folder, and falls back to the PC's login without an account", async () => {
  const tmux = new TmuxController({ store: memoryStore(), workspaceRoot: os.tmpdir() });
  tmux.engineAccountEnvironment = (id) => (id === "gemini-aaaaaaaaaaaaaaaaaaaaaaaa" ? { GEMINI_CLI_HOME: "/x/gemini-a" } : null);
  assert.deepEqual(await tmux.launchEnvironment("gemini", null, null, "gemini-aaaaaaaaaaaaaaaaaaaaaaaa"), ["env", "GEMINI_CLI_HOME=/x/gemini-a"]);
  assert.deepEqual(await tmux.launchEnvironment("gemini", null, null, "gemini-bbbbbbbbbbbbbbbbbbbbbbbb"), await tmux.launchEnvironment("gemini", null, null, null));
  assert.deepEqual(await tmux.launchEnvironment("codex", null, null, "gemini-aaaaaaaaaaaaaaaaaaaaaaaa"), []);
});

test("routes: each profile only sees and uses its accounts; manual offer; account switch of an agent", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-engine-routes-"));
  const { default: express } = await import("express");
  const app = express();
  app.use(express.json());
  app.use((request, response, next) => { request.profile = { id: request.get("x-profile") || "main" }; next(); });
  const accounts = new EngineAccounts({ store: memoryStore(), root });
  const store = memoryStore({ "noyau-1": { assistant: "antigravity", profileId: "main" }, "noyau-2": { assistant: "antigravity", profileId: "member" } });
  const started = [];
  const logins = {
    available: true,
    key: (engine, account) => `${engine}:${account}`,
    view: async () => null,
    start: async (job) => { started.push(job); return { state: "starting", startedAt: 1 }; },
    input: async () => ({ state: "waiting" }), cancel: async () => {},
  };
  const relaunched = [];
  let quotaEnv = null;
  const routes = registerEngineAccountRoutes(app, {
    accounts, logins, store, tmux: { list: async () => [{ id: "noyau-1" }, { id: "noyau-2" }] }, primaryProfileId: "main",
    binary: (engine) => `/bin/${engine}`, labels: (engine) => engine,
    readQuota: async (engine, env) => { quotaEnv = env; return { windows: [{ label: "Pro", remainingPercent: 60 }] }; },
    sessionOwned: (profileId, id) => store.get(id)?.profileId === profileId,
    relaunchAgent: async (id) => { relaunched.push([id, store.get(id).engineAccountId]); return { resumed: true }; },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (url, method = "GET", body, profile = "main") => fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", "x-profile": profile }, body: body && JSON.stringify(body) });
  try {
    const created = await send("/api/engine-accounts", "POST", { engine: "antigravity", name: "Ultra" });
    assert.equal(created.status, 201);
    const { account } = await created.json();
    assert.equal(account.connected, false);
    assert.equal((await send("/api/engine-accounts", "POST", { engine: "codex", name: "X" })).status, 400);

    // Another profile does not see this account and can neither edit it, sign it in, nor pick it for their agent.
    assert.deepEqual((await (await send("/api/engine-accounts", "GET", null, "member")).json()).accounts, []);
    assert.equal((await send(`/api/engine-accounts/${account.id}`, "PATCH", { name: "Volé" }, "member")).status, 404);
    assert.equal((await send(`/api/engine-accounts/${account.id}/login`, "POST", null, "member")).status, 404);
    assert.equal((await send("/api/sessions/noyau-1/engine-account", "GET", null, "member")).status, 404);
    assert.equal((await send("/api/sessions/noyau-2/engine-account", "POST", { accountId: account.id }, "member")).status, 404);

    // Guided sign-in: command run with the account folder, no browser.
    const login = await send(`/api/engine-accounts/${account.id}/login`, "POST");
    assert.equal(login.status, 202);
    assert.match(started[0].command, /^env BROWSER=true NO_BROWSER=true HOME=/);
    assert.ok(started[0].command.includes(accounts.directory(account.id)));

    // Offer picked by hand, marked as such.
    const patched = await (await send(`/api/engine-accounts/${account.id}`, "PATCH", { manualPlan: "google_ai_ultra" })).json();
    assert.deepEqual(patched.account.plan, { id: "google_ai_ultra", label: "Google AI Ultra", manual: true });
    assert.equal((await send(`/api/engine-accounts/${account.id}`, "PATCH", { manualPlan: "max_5x" })).status, 400);
    assert.deepEqual(routes.items("main").map((item) => [item.accountId, item.manualPlan]), [[account.id, "google_ai_ultra"]]);
    assert.deepEqual(routes.items("member"), []);

    // Not signed in yet: refused; signed in: restart on this account, then quota read with its environment.
    assert.equal((await send("/api/sessions/noyau-1/engine-account", "POST", { accountId: account.id })).status, 409);
    await signIn(accounts, account.id, "antigravity");
    assert.equal(await started[0].connected(), true);
    await send("/api/engine-accounts");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const list = await (await send("/api/engine-accounts")).json();
    assert.equal(list.accounts[0].quota[0].remainingPercent, 60);
    assert.deepEqual(quotaEnv, accounts.environment(account.id));
    const switched = await send("/api/sessions/noyau-1/engine-account", "POST", { accountId: account.id });
    assert.equal(switched.status, 200);
    assert.deepEqual(relaunched, [["noyau-1", account.id]]);
    assert.equal((await (await send("/api/sessions/noyau-1/engine-account")).json()).current, account.id);
    const candidates = await routes.candidates(store.get("noyau-1"));
    assert.equal(candidates[0].quota.windows[0].remainingPercent, 60);

    // Removal refused while an agent uses it.
    assert.equal((await send(`/api/engine-accounts/${account.id}`, "DELETE")).status, 409);
    await send("/api/sessions/noyau-1/engine-account", "POST", { accountId: null });
    assert.deepEqual(relaunched[1], ["noyau-1", null]);
    assert.equal((await send(`/api/engine-accounts/${account.id}`, "DELETE")).status, 200);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
