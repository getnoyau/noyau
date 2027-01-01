// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AccessSetupService } from "./access-setup.js";
import { VaultService } from "./vault.js";
import { ACCESS_SERVICES } from "../../packages/shared/access-services.js";

const GOOD = `sk_${"0123456789abcdef".repeat(4)}`;
const OLD = `sk_${"fedcba9876543210".repeat(4)}`;
const SCOPE = "project-p1";
const PASSWORD = "correct horse battery";
const RUN = { kind: "playbook", run: "r1", access: "zernio" };
const confirmAll = (service, accounts = {}) => ({ items: ACCESS_SERVICES[service].before.map((item) => item.id), accounts: Object.fromEntries(ACCESS_SERVICES[service].accounts.map((item) => [item.id, accounts[item.id] || ""])), ...(ACCESS_SERVICES[service].choice ? { use: "figures" } : {}) });
const CONFIRMED = confirmAll("zernio");

async function setup({ chrome = true, computer = false, answers = true, down = false } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-access-setup-"));
  const vault = new VaultService({ dataDir: dir, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  await vault.setup(SCOPE, PASSWORD);
  const env = { dir, vault, chrome, computer, answers, down, sent: [], regranted: [], isStopped: false, isPaused: false, granted: [], released: [], started: [], stopped: [], delivered: [], told: [], alive: new Set(), refusal: null };
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.zernio.com/v2/profiles?limit=100");
    const isGood = init.headers.authorization === `Bearer ${GOOD}`;
    const status = env.down ? 503 : isGood ? 200 : 401;
    return { status, ok: status === 200, json: async () => (status === 200 ? { data: [{ id: "a" }] } : { error: `bad key ${init.headers.authorization}` }) };
  };
  env.service = await new AccessSetupService({
    file: path.join(dir, "access-setups.json"), vault, vaultScope: (id) => `project-${id}`, fetchImpl,
    deps: {
      project: () => ({ name: "Atlas" }), browsers: async () => ({ computer: env.computer, chrome: env.chrome, missing: env.computer ? null : { code: "screenOff", action: "computer", message: "Computer control is turned off: turn it on first." } }),
      probe: async () => (env.answers ? { ok: true } : { ok: false, message: "no picture" }),
      grantScreen: async (agent, id) => { env.granted.push([agent, id]); },
      regrantScreen: async (agent, id) => { env.regranted.push([agent, id]); return env.isPaused ? "paused" : env.isStopped ? "off" : true; }, screenOff: () => (env.isStopped ? "agent" : null),
      sendAgent: async (_profile, agent, message) => { if (env.isUnreachable) throw new Error("gone"); env.sent.push([agent, message]); },
      releaseScreen: async (agent, id) => { env.released.push([agent, id]); }, agentAlive: (id) => env.alive.has(id),
      startAgent: async (_profile, input) => { env.started.push(input); const id = `agent-${env.started.length}`; env.alive.add(id); return { thread: { id } }; },
      stopAgent: async (_profile, id) => { env.stopped.push(id); },
      deliver: async (item, origin, use, result) => { let key = null; if (origin.kind === "plugin") await use((value) => { key = value; }); env.delivered.push({ origin, key, label: result.label }); return env.refusal ? { ok: false, error: env.refusal } : { ok: true }; },
      notify: async (view) => { env.told.push(view.status); },
    },
  }).load();
  env.start = (options = {}) => env.service.start("me", "p1", "zernio", { origin: RUN, confirmed: CONFIRMED, ...options });
  env.close = () => fs.rm(dir, { recursive: true, force: true });
  return env;
}
const save = (env, value) => env.vault.deposit(SCOPE, { service: "Zernio", values: { ZERNIO_API_KEY: value } }, { agent: "a", via: "browser-captured" });

test("a key the service refuses is reported without its value, and the agent can go on", async () => {
  const env = await setup();
  try {
    const { id } = await env.start();
    await save(env, OLD);
    await assert.rejects(env.service.check("p1", id), (error) => error.code === "key-refused" && /HTTP 401/.test(error.message) && !error.message.includes("fedcba"));
    assert.equal(env.service.list("p1")[0].status, "working");
    assert.equal((await env.service.failed("p1", id, "Zernio asks for a card.")).error, "Zernio asks for a card.");
  } finally { await env.close(); }
});

test("a vault locked meanwhile keeps the key sealed until the founder opens it", async () => {
  const env = await setup();
  try {
    const { id } = await env.start();
    env.vault.lock(SCOPE);
    assert.equal((await save(env, GOOD)).pending, true);
    assert.equal((await env.service.check("p1", id)).status, "vault-locked");
    await env.service.check("p1", id);
    assert.deepEqual(env.told, ["vault-locked"], "told once");
    await env.vault.unlock(SCOPE, PASSWORD);
    assert.equal((await env.service.check("p1", id)).status, "connected");
  } finally { await env.close(); }
});

test("an agent that created a key takes no picture afterwards: failed, cancelled or replaced by another agent", async () => {
  const env = await setup();
  try {
    for (const [index, end] of [(id) => env.service.failed("p1", id, "no"), (id) => env.service.cancel("p1", id)].entries()) {
      const { id } = await env.start();
      await end(id);
      env.alive.clear();
      assert.equal(env.service.isCreating(`agent-${index + 1}`), true);
    }
    await env.start();
    for (const agent of ["agent-1", "agent-2", "agent-3"]) assert.equal(env.service.isCreating(agent), true, agent);
    assert.equal(env.service.isCreating("agent-4"), false);
    assert.equal(env.service.list("p1")[0].formerAgents, undefined);
  } finally { await env.close(); }
});
