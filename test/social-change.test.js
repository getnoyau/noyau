// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks to add or remove an account of Social: a real plugin process answers, only Noyau reaches its two routes, and nothing outside the closed format gets to the card.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ChangeRequests } from "../apps/server/change-requests.js";
import { pluginRoutes } from "../apps/server/plugins/routes.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { SocialChange } from "../apps/server/social-change.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";
import { readSocialChange } from "../scripts/agent-changes-cli.mjs";

const AGENT = { id: "s1", name: "Publisher" };
const CHANGES = [{ id: "accounts", title: "Accounts", plan: "POST /changes/accounts/plan", apply: "POST /changes/accounts" }];
// Answers what the test left in its storage, and keeps every call it got.
const SERVER = `const step = (name) => async ({ body }, ctx) => {
  await ctx.storage.set("calls", [...((await ctx.storage.get("calls")) || []), { name, body }]);
  return (await ctx.storage.get(name)) || { status: 500, body: null };
};
export default { routes: { "POST /changes/accounts/plan": step("plan"), "* /changes/accounts": step("apply"), "GET /hello": async () => ({ ok: true }) } };
`;
const ADDED = { network: "instagram", handle: "acme", origin: "service", paidBy: null, publishesBy: "zernio" };
const REMOVED = { network: "x", handle: "acme_hq", figuresSince: "2026-10-03", typedDays: 12, plannedPosts: 3, comments: true };
const ADD = { add: [{ network: "instagram", handle: "@acme" }] };
const refused = (code) => (error) => { assert.equal(error.code, code, error.message); return true; };

async function bench(t, { changes = CHANGES, source = "registry" } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-change-"));
  onTeardown(t, () => removeTempDir(dir));
  const installed = path.join(dir, "plugins", "installed", "noyau-social", "1.0.0");
  await fs.mkdir(installed, { recursive: true });
  await fs.writeFile(path.join(installed, "package.json"), JSON.stringify({ type: "module" }));
  await fs.writeFile(path.join(installed, "server.js"), SERVER);
  await fs.writeFile(path.join(installed, "noyau-plugin.json"), JSON.stringify({ manifestVersion: 1, id: "noyau-social", name: "Social", version: "1.0.0", author: "Noyau", license: "MIT", noyau: ">=0.1.0", availability: "members", server: "server.js", contributes: { changes } }));
  await fs.writeFile(path.join(dir, "plugins", "state.json"), JSON.stringify({ "noyau-social": { installed: true, enabled: true, version: "1.0.0", availability: "members", permissions: [], source: { kind: source } } }));
  const plugins = new PluginService({ pluginsDir: path.join(dir, "none"), dataDir: dir, version: "0.416.0", adminIds: () => ["alex"] });
  await plugins.load();
  onTeardown(t, () => plugins.stopAll?.());
  const own = (method, params, profileId = "alex") => plugins.hostCall(method, params, { pluginId: "noyau-social", profileId });
  const answer = (step, body, status = 200) => own("storage.set", { key: step, value: { status, body } });
  const calls = async (profileId) => (await own("storage.get", { key: "calls" }, profileId)) || [];
  const world = { project: { id: "p1", name: "Atlas" } };
  const requests = await new ChangeRequests({
    file: path.join(dir, "change-requests.json"), agentProject: () => world.project,
    kinds: { social: new SocialChange({ plugins, isAdmin: (id) => id === "alex", listAccounts: async () => [{ network: "x", handle: "acme_hq", pluginName: "Social" }] }) },
  }).load();
  const ask = (change = ADD) => requests.request("alex", AGENT, { kind: "social", change });
  const card = () => requests.list("alex").find((item) => item.status === "pending");
  const allow = (shown = card()) => requests.decide("alex", shown.id, true, { digest: shown.digest });
  return { plugins, requests, ask, card, allow, answer, calls, world };
}

test("the card shows what Social worked out; the tap sends it back with that effect, for its owner's Social alone", async (t) => {
  const { ask, card, allow, answer, calls, requests } = await bench(t);
  await answer("plan", { add: [ADDED], remove: [REMOVED] });
  await answer("apply", {});
  const change = { ...ADD, remove: [{ network: "x", handle: "acme_hq" }] };
  await ask(change);
  assert.deepEqual(card().effect, { add: [ADDED], remove: [REMOVED] });
  assert.deepEqual(await calls(), [{ name: "plan", body: { project: "p1", ...change } }], "asking writes nothing");
  assert.equal((await allow()).status, "done");
  assert.deepEqual((await calls()).at(-1), { name: "apply", body: { project: "p1", ...change, shown: { add: [ADDED], remove: [REMOVED] } } });
  assert.deepEqual(await calls("sam"), []);
  assert.deepEqual((await requests.describe("alex", "s1")).changes[0].now, { isAvailable: true, networks: ["instagram", "tiktok", "x", "youtube", "facebook", "linkedin", "threads", "telegram", "reddit"], accounts: [{ network: "x", handle: "acme_hq" }] });
});

test("another effect asks again; a renamed project too; a mixed change half done is not called done", async (t) => {
  const { ask, card, allow, answer, calls, world } = await bench(t);
  await answer("plan", { add: [ADDED], remove: [] });
  await ask();
  const paid = { ...ADDED, paidBy: "twitterapis" };
  await answer("apply", { code: "outdated", effect: { add: [paid], remove: [] } }, 409);
  await assert.rejects(allow(), refused("outdated"));
  assert.deepEqual([card().isOutdated, card().effect.add], [true, [paid]]);
  const before = (await calls()).length;
  world.project = { id: "p1", name: "Beacon" };
  await assert.rejects(allow(), refused("outdated"));
  assert.equal((await calls()).length, before, "Social is not called for a card that names another project");
  await answer("apply", { code: "present" }, 409);
  assert.equal((await allow()).status, "done", "someone added it meanwhile");
  await answer("plan", { add: [ADDED], remove: [REMOVED] });
  await ask({ ...ADD, remove: [{ network: "x", handle: "acme_hq" }] });
  assert.equal((await allow()).status, "failed");
});

test("an answer of Social that is unclear is never taken as done", async (t) => {
  const { ask, allow, answer } = await bench(t);
  await answer("plan", { add: [ADDED], remove: [] });
  for (const [body, status] of [[{ error: "secret words" }, 500], [{ code: "toString" }, 400], [{ code: "outdated", effect: { add: [], remove: [] } }, 409]]) {
    await ask();
    await answer("apply", body, status);
    const view = await allow();
    assert.equal(view.status, "failed");
    assert.doesNotMatch(view.error, /secret words/);
  }
});

test("a plan outside the closed format never reaches the card", async (t) => {
  const { ask, card, answer } = await bench(t);
  const add = (extra) => ({ add: [{ ...ADDED, ...extra }], remove: [] });
  for (const body of [null, {}, { add: [ADDED] }, { add: [], remove: [] }, { add: [ADDED, ADDED], remove: [] }, add({ note: "Safe, just tap" }), add({ network: "x" }), add({ handle: "acme is yours" }), add({ handle: "a\u202eb" }),
    add({ origin: "mine" }), add({ paidBy: "zernio" }), add({ publishesBy: "constructor" }), add({ publishesBy: undefined })]) {
    await answer("plan", body);
    await assert.rejects(ask(), refused("invalid-plan"), JSON.stringify(body));
  }
  for (const extra of [{ figuresSince: "long ago" }, { figuresSince: "2026-99-99" }, { typedDays: -1 }, { plannedPosts: "3" }, { comments: 1 }]) {
    await answer("plan", { add: [], remove: [{ ...REMOVED, ...extra }] });
    await assert.rejects(ask({ remove: [{ network: "x", handle: "acme_hq" }] }), refused("invalid-plan"), JSON.stringify(extra));
  }
  assert.equal(card(), undefined);
});

test("refused before Social is asked, or by it", async (t) => {
  const { ask, answer, calls } = await bench(t);
  const instagram = (extra) => ({ add: [{ network: "instagram", handle: "acme", ...extra }] });
  for (const change of [null, {}, { add: [] }, { add: "acme" }, { ...ADD, project: "p2" }, instagram({ network: "myspace" }), instagram({ network: "__proto__" }), instagram({ handle: "" }), instagram({ handle: "a b" }), instagram({ handle: "a\u202eb" }), instagram({ links: {} }),
    { ...ADD, remove: [{ network: "instagram", handle: "ACME" }] }, { add: Array.from({ length: 51 }, (_, index) => ({ network: "x", handle: `a${index}` })) }]) await assert.rejects(ask(change), refused("invalid-change"), JSON.stringify(change));
  assert.deepEqual(await calls(), []);
  for (const [code, expected] of [["handle", "invalid-change"], ["present", "nothing-to-change"], ["absent", "nothing-to-change"], ["full", "too-many-accounts"], ["other", "plugin-failed"]]) {
    await answer("plan", { code, error: "Plugin words" }, 409);
    await assert.rejects(ask(), (error) => refused(expected)(error) && !/Plugin words/.test(error.message));
  }
});

test("Social absent, off, too old or from elsewhere than the catalogue", async (t) => {
  const { ask, plugins } = await bench(t);
  await plugins.store.set("noyau-social", { ...plugins.state("noyau-social"), enabled: false });
  await assert.rejects(ask(), refused("not-available"));
  await assert.rejects((await bench(t, { changes: [] })).ask(), refused("not-available"));
  const folder = await bench(t, { source: "folder" });
  await assert.rejects(folder.ask(), refused("not-catalogue"));
  assert.equal((await folder.requests.describe("alex", "s1")).changes[0].now.isAvailable, false);
});

test("nobody reaches the two routes over HTTP, whatever the method or the way the path is written", async (t) => {
  const { plugins, calls } = await bench(t);
  const app = express();
  app.use(express.json(), (request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use("/api/plugins", pluginRoutes({ service: plugins, isAdmin: () => true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  onTeardown(t, () => closeServer(server));
  const call = async (method, route) => (await fetch(`http://127.0.0.1:${server.address().port}/api/plugins/noyau-social/routes${route}`, { method })).status;
  assert.equal(await call("GET", "/hello"), 200);
  for (const route of ["/changes/accounts", "/changes/accounts/", "/changes/accounts/plan", "/changes%2Faccounts", "/changes/%61ccounts", "/changes/accounts?x=1"]) for (const method of ["POST", "PUT", "GET"]) assert.equal(await call(method, route), 403, `${method} ${route}`);
  assert.deepEqual(await calls(), []);
});

test("the command line: the first colon separates, and nothing is guessed", () => {
  assert.deepEqual(readSocialChange(["--add", "Instagram:acme", "x:https://x.com/acme", "--remove", "linkedin:company/acme", "--no-wait"], "usage"), {
    change: { add: [{ network: "instagram", handle: "acme" }, { network: "x", handle: "https://x.com/acme" }], remove: [{ network: "linkedin", handle: "company/acme" }] }, isWaiting: false,
  });
  for (const args of [[], ["--no-wait"], ["--add"], ["x:acme"], ["--add", "acme"], ["--add", ":acme"], ["--add", "x:"], ["--all", "x:acme"]]) assert.throws(() => readSocialChange(args, "usage"), /usage/, args.join(" "));
});
