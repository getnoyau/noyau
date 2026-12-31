// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AccessSetupService, confirmationOf } from "./access-setup.js";
import { accessSetupRoutes, agentAccessSetupRoutes } from "./access-setup-routes.js";
import { VaultService } from "./vault.js";
import { ACCESS_SERVICES, publicService } from "../../packages/shared/access-services.js";

const GOOD = `sk_${"0123456789abcdef".repeat(4)}`;
const OLD = `sk_${"fedcba9876543210".repeat(4)}`;
const SCOPE = "project-p1";
const PASSWORD = "correct horse battery";
const RUN = { kind: "playbook", run: "r1", access: "zernio" };
const PLUGIN = { kind: "plugin", plugin: "social", connection: "zernio" };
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

test("an agent gets the exact brief, then the checked key reaches whoever asked", async () => {
  const env = await setup();
  try {
    const started = await env.start({ founderLanguage: "fr" });
    assert.equal(started.status, "working");
    const { prompt } = env.started[0];
    for (const expected of [/dashboard\/api-keys/, /save-secret --name "Zernio" --secret ZERNIO_API_KEY/, new RegExp(`check ${started.id}`), /keep only publishing, analytics, accounts and files/, /Never add a payment method/, /"Noyau - Atlas"/, /\(fr\)/, /--chrome/]) assert.match(prompt, expected);
    // A second click, from a plugin this time, joins the work under way.
    assert.equal((await env.start({ origin: PLUGIN })).id, started.id);
    assert.equal(env.started.length, 1);
    assert.equal(env.service.isCreating("agent-1"), true);
    await assert.rejects(env.service.check("p1", started.id), (error) => error.code === "no-key");
    await save(env, GOOD);
    const done = await env.service.check("p1", started.id);
    assert.equal(done.status, "connected");
    assert.equal(done.label, "Zernio · 1 profile(s)");
    assert.deepEqual(env.delivered, [{ origin: RUN, key: null, label: done.label }, { origin: PLUGIN, key: GOOD, label: done.label }]);
    assert.equal(env.service.isCreating("agent-1"), true, "the page can still show the key once it is connected");
    assert.deepEqual(env.told, ["connected"]);
    assert.doesNotMatch(JSON.stringify(done) + await fs.readFile(path.join(env.dir, "access-setups.json"), "utf8").catch(() => ""), /0123456789abcdef/);
  } finally { await env.close(); }
});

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

test("a working key is reused, a refused one is replaced, a silent service changes nothing", async () => {
  const env = await setup({ chrome: false });
  try {
    await save(env, GOOD);
    assert.equal((await env.start()).status, "connected");
    assert.equal(env.started.length, 0, "no agent for a key the project already has");
    env.down = true;
    await assert.rejects(env.start(), (error) => error.statusCode === 502);
    Object.assign(env, { down: false, chrome: true });
    await save(env, OLD);
    assert.equal((await env.start()).status, "working");
    assert.equal(env.started.length, 1);
  } finally { await env.close(); }
});

test("nothing starts without the vault or a browser; the isolated one is a choice", async () => {
  const env = await setup({ chrome: false });
  try {
    await assert.rejects(env.start(), (error) => error.code === "no-browser" && /turned off/.test(error.message));
    env.vault.lock(SCOPE);
    await assert.rejects(env.start(), (error) => error.statusCode === 423);
    await env.vault.unlock(SCOPE, PASSWORD);
    await env.start({ browser: "chromium" });
    assert.match(env.started[0].prompt, /--isolated/);
  } finally { await env.close(); }
});

test("this computer comes first: the agent gets the screen for the key only, with the screen rules", async () => {
  const env = await setup({ computer: true, chrome: true });
  try {
    const { id } = await env.start();
    assert.equal(env.started[0].screenControl, true);
    assert.match(env.started[0].prompt, /this computer's real screen/);
    assert.doesNotMatch(env.started[0].prompt, /--chrome|Chrome for agents/);
    assert.deepEqual(env.granted, [["agent-1", id]]);
    assert.deepEqual(env.released, []);
    await save(env, GOOD);
    await env.service.check("p1", id);
    assert.deepEqual(env.released, [["agent-1", id]]);
  } finally { await env.close(); }
});

test("the screen is taken back when the work fails, waits for the vault, is stopped or loses its agent", async () => {
  const env = await setup({ computer: true });
  try {
    const first = await env.start();
    await env.service.failed("p1", first.id, "No.");
    env.alive.clear();
    const second = await env.start();
    env.vault.lock(SCOPE);
    await save(env, GOOD);
    await env.service.check("p1", second.id);
    await env.vault.unlock(SCOPE, PASSWORD);
    assert.deepEqual(env.released.map(([agent]) => agent), ["agent-1", "agent-2"]);
  } finally { await env.close(); }
  const other = await setup({ computer: true });
  try {
    const first = await other.start();
    await other.service.cancel("p1", first.id);
    await other.start();
    other.alive.clear();
    other.service.list("p1");
    assert.deepEqual(other.released.map(([agent]) => agent), ["agent-1", "agent-2"]);
  } finally { await other.close(); }
});

test("a screen that does not answer: the paired Chrome takes over, else the reason is said", async () => {
  const paired = await setup({ computer: true, answers: false });
  try {
    await paired.start();
    assert.equal(paired.started[0].screenControl, undefined);
    assert.match(paired.started[0].prompt, /--chrome/);
    assert.deepEqual(paired.granted, []);
  } finally { await paired.close(); }
  const alone = await setup({ computer: true, answers: false, chrome: false });
  try {
    await assert.rejects(alone.start(), (error) => error.code === "no-browser" && /no picture/.test(error.message));
    assert.equal(alone.started.length, 0);
  } finally { await alone.close(); }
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

test("a plugin's refusal, a stopped agent and a cancel are told apart", async () => {
  const env = await setup();
  try {
    const first = await env.start({ origin: PLUGIN });
    await save(env, GOOD);
    env.refusal = "This key cannot read accounts.";
    assert.deepEqual([(await env.service.check("p1", first.id)).status, env.service.list("p1")[0].error], ["failed", "This key cannot read accounts."]);
    await save(env, OLD);
    env.alive.clear();
    await env.start({ origin: PLUGIN });
    env.alive.clear();
    assert.match(env.service.list("p1")[0].error, /agent stopped/);
    const again = await env.start({ origin: PLUGIN });
    assert.equal((await env.service.cancel("p1", again.id)).status, "cancelled");
    assert.deepEqual(env.stopped, ["agent-3"]);
    await assert.rejects(env.service.check("p1", again.id), /over/);
  } finally { await env.close(); }
});

test("routes: the owner starts it, only its own agent ends it, tokens are refused", async () => {
  const env = await setup();
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "me" }; request.agentSessionId = request.get("x-agent") || undefined; request.apiTokenId = request.get("x-token") || undefined; next(); });
  app.use("/api/agent/access-setups", agentAccessSetupRoutes({ setups: env.service, caller: (request) => ({ projectId: request.get("x-project") || "p1", names: [request.get("x-agent")] }) }));
  app.use("/api", accessSetupRoutes({
    setups: env.service, canUseVault: (id) => id !== "guest", browsers: async () => ({ computer: true, chrome: false, missing: null }), originOf: () => RUN,
    ownerProject: (request) => { if (request.profile.id !== "me") throw Object.assign(new Error("no"), { statusCode: 404 }); return request.params.id; },
  }));
  const server = await new Promise((resolve) => { const item = app.listen(0, "127.0.0.1", () => resolve(item)); });
  const call = async (method, route, { body, ...headers } = {}) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { "content-type": "application/json", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
    return { status: reply.status, body: await reply.json() };
  };
  const base = "/api/projects/p1/access-setups";
  try {
    const start = (headers = {}) => call("POST", base, { body: { service: "zernio", confirmed: CONFIRMED }, ...headers });
    for (const [headers, status] of [[{ "x-agent": "agent-1" }, 403], [{ "x-token": "t" }, 403], [{ "x-profile": "guest" }, 403], [{ "x-profile": "other" }, 404]]) assert.equal((await start(headers)).status, status);
    assert.equal((await call("POST", base, { body: { service: "constructor" } })).status, 404);
    await save(env, GOOD);
    const named = (await call("GET", base)).body;
    assert.deepEqual(named.services.filter((item) => item.isStored).map(({ id, storedEntry }) => [id, storedEntry]), [["zernio", "Zernio"]]);
    assert.doesNotMatch(JSON.stringify(named), /0123456789abcdef/);
    for (const headers of [{ "x-agent": "agent-1" }, { "x-token": "t" }, { "x-profile": "guest" }]) assert.equal((await call("GET", base, headers)).status, 403);
    await env.vault.useValue(SCOPE, { entry: "Zernio", name: "ZERNIO_API_KEY", agent: "a", purpose: "test" }, () => {});
    await save(env, OLD);
    const { setup } = (await start()).body;
    const seen = (await call("GET", base)).body;
    assert.equal(seen.setups[0].id, setup.id);
    assert.equal(seen.services[0].recipe, undefined);
    const agent = `/api/agent/access-setups/${setup.id}/check`;
    assert.equal((await call("POST", agent, { "x-agent": "agent-2" })).status, 403);
    assert.equal((await call("POST", agent, { "x-agent": "agent-1", "x-project": "p2" })).status, 404);
    await save(env, GOOD);
    const done = await call("POST", agent, { "x-agent": "agent-1" });
    assert.equal(done.body.status, "connected");
    assert.doesNotMatch(JSON.stringify([done.body, (await call("GET", base)).body]), /0123456789abcdef/);
  } finally { server.close(); server.closeAllConnections(); await env.close(); }
});

test("an agent that acts before its start has answered is known, and takes no picture meanwhile", async () => {
  const env = await setup();
  try {
    let release;
    const startAgent = env.service.deps.startAgent;
    env.service.deps.startAgent = async (...args) => { await new Promise((resolve) => { release = resolve; }); return startAgent(...args); };
    const starting = env.start();
    while (!release) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(env.service.isCreating("agent-1", "p1"), true);
    assert.equal(env.service.isCreating("agent-1", "p2"), false);
    let isSettled = false;
    const settled = env.service.settled("p1").then(() => { isSettled = true; });
    await env.service.settled("p2");
    assert.equal(isSettled, false);
    release();
    await settled;
    assert.equal(env.service.list("p1")[0].agentId, "agent-1");
    assert.equal(env.service.isCreating("agent-2", "p1"), false, "once it is known, only that agent is held");
    await starting;
  } finally { await env.close(); }
});

test("every service says who does what in four languages, and its brief names its own page, entry and field", async () => {
  const { ACCESS_SERVICES } = await import("../../packages/shared/access-services.js");
  const env = await setup();
  try {
    for (const [id, service] of Object.entries(ACCESS_SERVICES)) {
      assert.equal(service.id, id);
      for (const text of [...service.founder, ...service.agent, ...(service.note ? [service.note] : [])]) for (const language of ["en", "fr", "es", "de"]) assert.ok(text[language], `${id}: ${language}`);
      const prompt = env.service.brief({ id: "acs-1", service: id, projectId: "p1" }, "chrome");
      for (const expected of [service.url, `--name "${service.entry}" --secret ${service.field}`, "check acs-1", "warns about automation", "end with fail"]) assert.ok(prompt.includes(expected), `${id}: ${expected}`);
      assert.doesNotMatch(prompt, /<project>/);
      assert.match(prompt, /Terms are never yours: .*developer agreements, API and product terms/, id);
      assert.doesNotMatch(prompt, /terms (?:are yours|yourself)|tick the sign-up/, id);
    }
    for (const service of ["instagram", "facebook"]) assert.match(env.service.brief({ id: "acs-1", service, projectId: "p1" }, "chrome"), /development mode: never publish it, never start an app review or a business verification/);
    assert.match(env.service.brief({ id: "acs-1", service: "linkedin", projectId: "p1" }, "chrome"), /Never create a Page.*[\s\S]*Never start a review, and never verify the Page[\s\S]*Never publish anything/);
    assert.match(env.service.brief({ id: "acs-1", service: "x", projectId: "p1" }, "chrome"), /They write it, or their own words\. Never fill or change that field yourself[\s\S]*never enter a card[\s\S]*stop with fail and say: "X asks for a payment[\s\S]*reads nothing until the founder buys credits/);
    assert.match(env.service.brief({ id: "acs-1", service: "youtube", projectId: "p1" }, "chrome"), /API restrictions: YouTube Data API v3 only.*service account box unticked/);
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

test("LinkedIn without a company page: the founder reads why in their language and where to create one; other services have no such end", async () => {
  const { publicService } = await import("../../packages/shared/access-services.js");
  const env = await setup();
  try {
    const { needs } = ACCESS_SERVICES.linkedin;
    await fs.access(new URL(`../../playbooks/${needs.playbook}.json`, import.meta.url));
    for (const language of ["en", "fr", "es", "de"]) assert.ok(needs.missing[language], language);
    const { id } = await env.service.start("owner", "p1", "linkedin", { origin: { kind: "plugin", plugin: "social", connection: "linkedin" }, founderLanguage: "fr", confirmed: confirmAll("linkedin") });
    const brief = env.service.brief({ id, service: "linkedin", projectId: "p1" }, "chrome");
    assert.match(brief, new RegExp(`manages no company Page: .*noyau-access.mjs fail ${id} --missing`));
    const ended = await env.service.failed("p1", id, "", { isMissing: true });
    assert.deepEqual([ended.status, ended.isMissing, ended.error], ["failed", true, needs.missing.fr]);
    assert.equal(publicService(ACCESS_SERVICES.linkedin).needs.playbook, "linkedin-page");
    const zernio = await env.start();
    await assert.rejects(env.service.failed("p1", zernio.id, "", { isMissing: true }), /needs nothing beforehand/);
    assert.doesNotMatch(env.service.brief({ id: "acs-1", service: "zernio", projectId: "p1" }, "chrome"), /--missing/);
  } finally { await env.close(); }
});

test("a question left unanswered is not the end: after a fail the agent takes it up again, with its screen right", async () => {
  const env = await setup({ computer: true });
  try {
    const { id } = await env.start();
    const { prompt } = env.started[0];
    assert.match(prompt, new RegExp(`do not run fail\\. .*noyau-access\\.mjs resume ${id} first`));
    assert.match(prompt, /close the window or dialog that shows the key, if there is one, BEFORE check/);
    const order = ["save-secret --name", "BEFORE check", `noyau-access.mjs check ${id}`].map((text) => prompt.indexOf(text));
    assert.deepEqual([...order].sort((a, b) => a - b), order, "save, close the window, then check");
    assert.ok(order[0] >= 0);
    assert.match(prompt, /Never ask the founder to connect, copy, paste or type the key or a vault entry/);
    await env.service.failed("p1", id, "No answer about the account.");
    const resumed = await env.service.resume("p1", id);
    assert.deepEqual([resumed.status, resumed.error, resumed.hasScreen], ["working", null, true]);
    assert.deepEqual(env.regranted, [["agent-1", id]]);
    // Said too early once more, and checked straight away: the key connects all the same.
    await env.service.failed("p1", id, "Still no answer.");
    await assert.rejects(env.service.check("p1", id, { caller: "own" }), (error) => error.code === "no-key");
    assert.equal(env.service.list("p1")[0].status, "working", "back to work, the key still to be saved");
    await env.service.failed("p1", id, "Too late.");
    await save(env, GOOD);
    await assert.rejects(env.service.check("p1", id), /over/, "the founder's own check revives nothing");
    assert.equal((await env.service.check("p1", id, { caller: "own" })).status, "connected");
  } finally { await env.close(); }
});

test("a second click while the agent is there goes to that agent, never to a second one", async () => {
  const env = await setup({ computer: true });
  try {
    const { id } = await env.start();
    await env.service.failed("p1", id, "No answer.");
    const again = await env.start({ origin: PLUGIN });
    assert.deepEqual([again.id, again.status, again.agentId, env.started.length], [id, "working", "agent-1", 1]);
    assert.equal(again.origins.length, 2);
    assert.equal(env.sent.length, 1);
    assert.equal(env.sent[0][0], "agent-1");
    assert.match(env.sent[0][1], new RegExp(`do not start a second one[\\s\\S]*resume ${id}`));
    assert.deepEqual(env.regranted, [["agent-1", id]]);
  } finally { await env.close(); }
});

test("an agent that cannot be reached, or whose screen the founder stopped, is replaced; its old id reaches the new work", async () => {
  for (const reason of ["isUnreachable", "isStopped"]) {
    const env = await setup({ computer: true });
    try {
      const first = await env.start();
      await env.service.failed("p1", first.id, "No answer.");
      env[reason] = true;
      const second = await env.start();
      assert.deepEqual([second.agentId, second.id === first.id, env.sent.length], ["agent-2", false, 0], reason);
      assert.equal(env.service.callerOf("p1", first.id, ["agent-1"]), "former");
      assert.equal(env.service.callerOf("p1", second.id, ["agent-1"]), null, "by its old id only");
      assert.equal(env.service.callerOf("p1", first.id, ["agent-9"]), null);
      assert.equal((await env.service.resume("p1", first.id, { caller: "former" })).agentId, "agent-2");
      await save(env, GOOD);
      const done = await env.service.check("p1", first.id, { caller: "former" });
      assert.deepEqual([done.id, done.status], [second.id, "connected"]);
    } finally { await env.close(); }
  }
});

test("what the founder cancelled never comes back", async () => {
  const env = await setup({ computer: true });
  try {
    const { id } = await env.start();
    await env.service.cancel("p1", id);
    await save(env, GOOD);
    await assert.rejects(env.service.resume("p1", id), /cancelled/);
    await assert.rejects(env.service.check("p1", id, { caller: "own" }), /cancelled/);
    assert.equal(env.service.list("p1")[0].status, "cancelled");
    assert.equal(env.delivered.length, 0);
    await env.vault.deposit(SCOPE, { service: "Zernio", values: { ZERNIO_API_KEY: OLD } }, { agent: "a", via: "browser-captured" });
    const next = await env.start();
    assert.equal(next.agentId, "agent-2", "a new click after a cancel is a new agent");
    assert.throws(() => env.service.find("p1", id), /no longer exists/);
  } finally { await env.close(); }
});

test("routes: an agent resumes its own work only, and a replaced one cannot fail the work that took over", async () => {
  const env = await setup();
  const app = express();
  app.use(express.json());
  app.use("/a", agentAccessSetupRoutes({ setups: env.service, caller: (request) => ({ projectId: "p1", names: [request.get("x-agent")] }) }));
  const server = await new Promise((resolve) => { const item = app.listen(0, "127.0.0.1", () => resolve(item)); });
  const call = async (id, verb, agent) => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/a/${id}/${verb}`, { method: "POST", headers: { "content-type": "application/json", "x-agent": agent }, body: JSON.stringify({ reason: "stop" }) });
    return { status: reply.status, body: await reply.json() };
  };
  try {
    const first = await env.start();
    await env.service.failed("p1", first.id, "No answer.");
    assert.equal((await call(first.id, "resume", "agent-2")).status, 403);
    assert.equal((await call(first.id, "resume", "agent-1")).body.status, "working");
    env.alive.clear();
    const second = await env.start();
    const failed = await call(first.id, "fail", "agent-1");
    assert.deepEqual([failed.body.id, failed.body.status], [second.id, "working"]);
    assert.equal((await call(second.id, "fail", "agent-1")).status, 403);
    await save(env, GOOD);
    assert.equal((await call(first.id, "check", "agent-1")).body.status, "connected");
  } finally { server.close(); server.closeAllConnections(); await env.close(); }
});

test("a key the vault holds is named, and connected without any browser or agent; a refused or missing one starts nothing", async () => {
  const env = await setup({ chrome: false });
  try {
    assert.deepEqual(await env.service.stored("p1", ["zernio", "youtube"]), { locked: false, entries: {} });
    await assert.rejects(env.start({ use: "vault" }), (error) => error.code === "no-key");
    await save(env, OLD);
    await assert.rejects(env.start({ use: "vault" }), (error) => error.code === "key-refused" && !error.message.includes("fedcba"));
    assert.deepEqual([env.started.length, env.service.list("p1")], [0, []]);
    await save(env, GOOD);
    assert.deepEqual(await env.service.stored("p1", ["zernio", "youtube"]), { locked: false, entries: { zernio: "Zernio" } });
    assert.deepEqual((await env.service.stored("p2", ["zernio"])).entries, {}, "another project's key is never named");
    env.vault.lock(SCOPE);
    assert.deepEqual(await env.service.stored("p1", ["zernio"]), { locked: true, entries: { zernio: "Zernio" } });
    await assert.rejects(env.start({ use: "vault" }), (error) => error.statusCode === 423);
    await env.vault.unlock(SCOPE, PASSWORD);
    const done = await env.start({ origin: PLUGIN, use: "vault" });
    assert.deepEqual([done.status, done.agentId, env.started.length], ["connected", null, 0]);
    assert.deepEqual(env.delivered.map(({ origin, key }) => [origin, key]), [[PLUGIN, GOOD]]);
    assert.equal(env.service.isCreating("agent-1", "p1"), false);
  } finally { await env.close(); }
});

test("a new key is created even when the vault holds a working one, and a second click does not fall back on the old one", async () => {
  const env = await setup();
  try {
    await save(env, GOOD);
    const fresh = await env.start({ use: "new" });
    assert.deepEqual([fresh.status, fresh.agentId], ["working", "agent-1"]);
    await env.service.failed("p1", fresh.id, "No answer.");
    const again = await env.start();
    assert.deepEqual([again.id, again.status, env.delivered.length, env.sent.length], [fresh.id, "working", 0, 1]);
  } finally { await env.close(); }
});

test("a key given to a second plugin keeps the first one said, without delivering to it again", async () => {
  const env = await setup();
  try {
    await save(env, GOOD);
    await env.start({ origin: PLUGIN, use: "vault" });
    const other = { kind: "plugin", plugin: "stats", connection: "zernio" };
    const shared = await env.start({ origin: other, use: "vault" });
    assert.deepEqual(shared.origins, [{ kind: "plugin", plugin: "stats" }, { kind: "plugin", plugin: "social", served: true }]);
    assert.deepEqual(env.delivered.map((item) => item.origin.plugin), ["social", "stats"]);
    const again = await env.start();
    assert.deepEqual(again.origins.map(({ plugin, served }) => [plugin, Boolean(served)]), [[undefined, false], ["social", true], ["stats", true]]);
  } finally { await env.close(); }
});

test("a new key asked: the former one of the vault does not pass for it", async () => {
  const env = await setup();
  try {
    await save(env, GOOD);
    const { id } = await env.start({ use: "new" });
    await assert.rejects(env.service.check("p1", id, { caller: "own" }), (error) => error.code === "no-new-key" && !error.message.includes("0123456789abcdef"));
    assert.equal(env.service.list("p1")[0].status, "working");
    assert.equal(env.delivered.length, 0);
    await save(env, OLD);
    await assert.rejects(env.service.check("p1", id, { caller: "own" }), (error) => error.code === "key-refused", "another key is checked as usual");
    assert.doesNotMatch(await fs.readFile(path.join(env.dir, "access-setups.json"), "utf8"), /[0-9a-f]{64}/);
  } finally { await env.close(); }
});

test("no agent starts, and none is taken up again, before every prerequisite and account is confirmed", async () => {
  const env = await setup();
  try {
    for (const confirmed of [null, { items: [], accounts: { zernio: "" } }, { items: ["zernio"] }, { items: ["zernio"], accounts: {} }, { items: ["zernio"], accounts: { zernio: null } }]) {
      await assert.rejects(env.start({ confirmed }), (error) => error.code === "confirm-first" && error.statusCode === 409, JSON.stringify(confirmed));
    }
    assert.deepEqual([env.started.length, env.granted.length, env.service.list("p1").length], [0, 0, 0]);
    const { id } = await env.start();
    await env.service.failed("p1", id, "No answer.");
    await assert.rejects(env.start({ confirmed: null }), (error) => error.code === "confirm-first");
    assert.deepEqual([env.started.length, env.sent.length, env.service.list("p1")[0].status], [1, 0, "failed"]);
    // A key the vault already holds needs no agent, so nothing to confirm.
    await save(env, GOOD);
    assert.equal((await env.start({ confirmed: null })).status, "connected");
    assert.equal(env.started.length, 1);
  } finally { await env.close(); }
});

test("a named account other than the one signed in stops the agent until the founder has spoken", async () => {
  const env = await setup();
  try {
    const { id, confirmed } = await env.start({ confirmed: confirmAll("zernio", { zernio: "@Atlas" }) });
    assert.deepEqual(confirmed, { zernio: "@Atlas" });
    assert.match(env.started[0].prompt, new RegExp(`the founder named "@Atlas"[^\\n]*noyau-access.mjs account ${id} zernio`));
    assert.match(env.started[0].prompt, /do not ask again: A Zernio account/);
    await save(env, GOOD);
    const check = () => env.service.check("p1", id, { caller: "own" });
    await assert.rejects(check(), (error) => error.code === "account-unconfirmed");
    const other = await env.service.report("p1", id, { account: "zernio", found: "perso" });
    assert.deepEqual([other.matches, other.named, other.found], [false, "@Atlas", "perso"]);
    await assert.rejects(check(), (error) => error.code === "account-unconfirmed");
    assert.equal(env.delivered.length, 0);
    assert.equal((await env.service.report("p1", id, { account: "zernio", found: "atlas" })).matches, true);
    assert.equal((await check()).status, "connected");
    await assert.rejects(env.service.report("p1", id, { account: "bank", found: "x" }), /Say which account/);
  } finally { await env.close(); }
});

test("the founder can keep the account found, and the one signed in needs no report", async () => {
  const env = await setup();
  try {
    const first = await env.start({ confirmed: confirmAll("zernio", { zernio: "atlas" }) });
    assert.equal((await env.service.report("p1", first.id, { account: "zernio", found: "perso", isChosen: true })).matches, true);
    await save(env, GOOD);
    assert.equal((await env.service.check("p1", first.id, { caller: "own" })).status, "connected");
    await env.close();
  } finally { await env.close(); }
  const signed = await setup();
  try {
    const { id } = await signed.start();
    assert.match(signed.started[0].prompt, /use the one already signed in/);
    await save(signed, GOOD);
    assert.equal((await signed.service.check("p1", id, { caller: "own" })).status, "connected");
  } finally { await signed.close(); }
});

test("computer control turned off stays off on resume, and the reply says where it was turned off", async () => {
  const env = await setup({ computer: true });
  try {
    const { id } = await env.start();
    env.isStopped = true;
    assert.equal(env.service.list("p1")[0].screenOff, "agent");
    const resumed = await env.service.resume("p1", id);
    assert.deepEqual([resumed.hasScreen, resumed.screen, resumed.screenOff], [false, "off", "agent"]);
    assert.equal(env.granted.length, 1, "nothing gave the right again");
    env.isStopped = false;
    assert.equal((await env.service.resume("p1", id)).hasScreen, true);
    assert.equal(env.service.list("p1")[0].screenOff, undefined);
  } finally { await env.close(); }
});

test("an agent the founder stopped is told it is paused on resume, not that its setting is off", async () => {
  const env = await setup({ computer: true });
  try {
    const { id } = await env.start();
    env.isPaused = true;
    const resumed = await env.service.resume("p1", id);
    assert.deepEqual([resumed.hasScreen, resumed.screen, resumed.screenOff], [false, "paused", undefined]);
  } finally { await env.close(); }
});

test("the Instagram key takes no right that was not chosen, and posting stays not ready until the app is Live", async () => {
  const figures = confirmAll("instagram");
  const posts = { ...figures, use: "posts" };
  assert.equal(confirmationOf("instagram", { ...figures, use: undefined }), null, "nothing is preselected");
  assert.equal(confirmationOf("instagram", { ...figures, use: "everything" }), null);
  assert.equal(confirmationOf("instagram", posts).use, "posts");
  assert.equal(publicService(ACCESS_SERVICES.instagram).choice.options.some((option) => option.words || option.steps), false);
  const env = await setup();
  try {
    const brief = (use) => env.service.brief({ id: "acs-1", service: "instagram", projectId: "p1", way: "chrome", confirmed: { use } });
    assert.match(brief("figures"), /under Permissions choose instagram_basic and instagram_manage_insights \([^)]*\), remove[^\n]*publishing/);
    assert.doesNotMatch(brief("figures"), /content_publish|to Live|<[a-z-]+-(?:rights|rule|app)>/);
    assert.match(brief("posts"), /instagram_content_publish/);
    // An older app keeps the Live step when posts are chosen.
    assert.match(brief("figures"), /save it at once, and go to the check\. Skip the steps below\./);
    assert.match(brief("posts"), /save it at once, then skip the other steps below, but not the one that starts with "Last step"/);
    assert.doesNotMatch(brief("posts"), /go to the check\. Skip/);
    assert.match(brief("posts"), /\d+\. Last step, once the key is saved/);
    assert.match(brief("posts"), /Switch only after a yes/);
    assert.match(brief("posts"), /noyau-access\.mjs app acs-1 live/);
    assert.doesNotMatch(brief("posts"), /<report-app>|<app-rule>|<facebook-rights>/);
  } finally { await env.close(); }
});

test("an app seen Live counts again for the same key only", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-key-live-"));
  try {
    let token = "EAAfirst";
    const vault = { names: async () => ({ initialized: true, unlocked: true, entries: [{ service: "Instagram access token", secrets: ["INSTAGRAM_INSIGHTS_TOKEN"] }] }), useValue: async (_scope, _wanted, consume) => consume(token) };
    const fetchImpl = async (url) => ({ status: 200, ok: true, json: async () => (/\/(insights|content_publishing_limit)$/.test(new URL(url).pathname) ? { data: [] } : { data: [{ id: "1", username: "atlas" }] }) });
    const service = await new AccessSetupService({ file: path.join(dir, "s.json"), vault, vaultScope: (id) => id, fetchImpl, deps: { deliver: async () => ({ ok: true }) } }).load();
    const origin = { kind: "playbook", run: "r", access: "instagram" };
    const again = () => service.start("me", "p1", "instagram", { origin });
    await again();
    const seen = service.store.get("p1:instagram");
    await service.finish(Object.assign(seen, { isAppLive: true }), { label: "Instagram · @atlas", publishes: true });
    assert.equal((await again()).isAppLive, true, "the same key");
    const current = service.store.get("p1:instagram");
    await service.reportApp("p1", current.id, { isLive: false });
    await service.finish(current, { label: "Instagram · @atlas", publishes: true });
    assert.equal(current.isAppLive, false, "development reported for that same key stays");
    assert.equal((await again()).isAppLive, undefined);
    await service.finish(Object.assign(service.store.get("p1:instagram"), { isAppLive: true }), { label: "Instagram · @atlas", publishes: true });
    const unsaid = (use) => service.finish(Object.assign(service.store.get("p1:instagram"), { isAppLive: false, liveKey: null, confirmed: { use } }), { label: "Facebook · Atlas" });
    const asked = await unsaid("posts");
    assert.deepEqual([asked.label, asked.publishes, "publishes" in service.view(asked)], ["Facebook · Atlas · app not seen Live", undefined, false], "not known is never yes");
    assert.equal((await unsaid("figures")).label, "Facebook · Atlas");
    Object.assign(service.store.get("p1:instagram"), { isAppLive: true, confirmed: undefined });
    await service.finish(service.store.get("p1:instagram"), { label: "Instagram · @atlas", publishes: true });
    token = "EAAanother";
    const other = await again();
    assert.equal(other.isAppLive, undefined, "a key that may come from another app");
    assert.match(other.label, /app not seen Live/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("check offers a connected key again to a playbook plugin that refused it, and to nobody else", async () => {
  const env = await setup();
  let isUnlinked = false;
  env.service.deps.needsLink = async (_setup, origin) => origin.kind === "playbook" && isUnlinked;
  try {
    const started = await env.start({ founderLanguage: "fr" });
    await env.start({ origin: PLUGIN });
    await save(env, GOOD);
    await env.service.check("p1", started.id);
    env.delivered.length = 0;
    await env.service.check("p1", started.id);
    assert.deepEqual(env.delivered, [], "a linked key is left alone");
    isUnlinked = true;
    assert.equal((await env.service.check("p1", started.id)).status, "connected");
    assert.deepEqual(env.delivered.map((item) => item.origin), [RUN], "the plugin that has it is not given it again");
    env.delivered.length = 0;
    env.down = true;
    await assert.rejects(env.service.check("p1", started.id), (error) => error.code === "key-refused");
    assert.deepEqual(env.delivered, [], "an unchecked key is not offered");
  } finally { await env.close(); }
});
