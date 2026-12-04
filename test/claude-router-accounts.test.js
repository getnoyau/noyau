// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeAccounts, routerBaseUrl } from "../apps/server/claude-accounts.js";
import { ClaudeAccountQuotas } from "../apps/server/claude-account-quotas.js";

const memoryStore = () => { const data = new Map(); return { get: (id) => data.get(id), set: async (id, value) => { if (value === null) data.delete(id); else data.set(id, value); }, remove: async (id) => data.delete(id), all: () => Object.fromEntries(data) }; };
const TOKEN = "sk-or-v1-test-token";

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-router-"));
  const store = memoryStore();
  const accounts = new ClaudeAccounts({ store, root: path.join(root, "accounts"), sharedRoot: path.join(root, "shared"), run: async () => { throw new Error("claude must not be launched"); } });
  return { root, store, accounts };
}

test("routerBaseUrl accepts OpenRouter, https and local http only", () => {
  assert.equal(routerBaseUrl("openrouter", "https://ailleurs.example"), "https://openrouter.ai/api");
  assert.equal(routerBaseUrl("custom", "https://api.example.com/anthropic/"), "https://api.example.com/anthropic");
  assert.equal(routerBaseUrl("custom", "http://127.0.0.1:3456"), "http://127.0.0.1:3456");
  assert.throws(() => routerBaseUrl("custom", "http://api.example.com"), /https/);
  assert.throws(() => routerBaseUrl("custom", "https://user:pw@api.example.com"), /Invalid provider address/);
  assert.throws(() => routerBaseUrl("inconnu", "https://x.example"), /Unknown provider/);
});

test("provider account: key written as 0600, never listed, erased on deletion", async () => {
  const { store, accounts } = await setup();
  const account = await accounts.addRouter({ name: "OpenRouter", preset: "openrouter", token: TOKEN, model: "anthropic/claude-sonnet-4.5" });
  const file = path.join(accounts.directory(account.id), "settings.json");
  const settings = JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual(settings.env, { ANTHROPIC_BASE_URL: "https://openrouter.ai/api", ANTHROPIC_AUTH_TOKEN: TOKEN, ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "anthropic/claude-sonnet-4.5" });
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(store.all()).includes(TOKEN));
  assert.ok(!JSON.stringify(accounts.list()).includes(TOKEN));
  assert.equal(accounts.list()[0].router.label, "OpenRouter");
  assert.equal(accounts.loginCommand(account.id), null);
  assert.deepEqual(await accounts.inspect(account.id), { connected: true, identity: null, plan: null });

  // Edit without a new key: the key stays, the model changes; preparation without wiping the env.
  await accounts.updateRouter(account.id, { model: "" });
  await accounts.prepare(account.id);
  const updated = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(updated.env.ANTHROPIC_AUTH_TOKEN, TOKEN);
  assert.equal(updated.env.ANTHROPIC_MODEL, undefined);
  await accounts.assertCompatible(account.id, os.tmpdir());

  await accounts.remove(account.id, {});
  assert.ok(!(await fs.readFile(file, "utf8")).includes(TOKEN));
});

test("invalid key refused without leaving an account", async () => {
  const { store, accounts } = await setup();
  await assert.rejects(accounts.addRouter({ name: "X", preset: "openrouter", token: "court" }), /Invalid API key/);
  await assert.rejects(accounts.addRouter({ name: "X", preset: "custom", baseUrl: "http://example.com", token: TOKEN }), /https/);
  assert.deepEqual(store.all(), {});
});

test("quotas: a provider has neither quota reading nor identity", async () => {
  const { store, accounts } = await setup();
  const account = await accounts.addRouter({ name: "Routeur", preset: "custom", baseUrl: "http://localhost:3456", token: TOKEN });
  let quotaReads = 0;
  const quotas = new ClaudeAccountQuotas({ accounts, store: memoryStore(), primaryQuota: { refresh: async () => {} }, quotaFactory: () => ({ refresh: async () => { quotaReads += 1; } }) });
  accounts.inspect = ((inspect) => async (id) => id ? inspect.call(accounts, id) : { connected: false, identity: null })(accounts.inspect);
  const view = await quotas.refresh();
  assert.equal(quotaReads, 0);
  const row = view.find((item) => item.id === account.id);
  assert.equal(row.connected, true);
  assert.equal(row.router.baseUrl, "http://localhost:3456");
  assert.equal(row.quota, null);
  assert.ok(!JSON.stringify(view).includes(TOKEN));
  assert.ok(store.get(account.id).router);
});
