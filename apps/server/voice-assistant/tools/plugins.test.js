// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { VoiceAssistant } from "../loop.js";
import { loadGroups } from "../registry.js";
import { resolveRange } from "../_plugin-params.js";
import { dynamic } from "./plugins.js";

const NOW = new Date("2026-12-21T10:00:00");
const known = { agents: [], projects: [{ id: "p1", name: "Harbor" }, { id: "p2", name: "Quivote" }], pages: [] };
const calls = [];
const declaration = {
  id: "social", name: "Social",
  links: [
    { id: "calendar", view: "main", title: "Calendar", aliases: ["agenda"], params: { tab: { type: "enum", values: ["overview", "calendar"], required: true }, project: { type: "project", required: false } } },
    { id: "overview", view: "main", title: "Overview", params: { project: { type: "project", required: true }, metric: { type: "enum", values: ["followers", "impressions"], required: true }, range: { type: "range", required: false } } },
  ],
  queries: [{ id: "figures", description: "Metric value and change over a range.", route: "GET /voice/figures", returns: "{ value, previous }", params: { project: { type: "project", required: true }, metric: { type: "enum", values: ["followers", "impressions"], required: true }, range: { type: "range", required: true } } }],
};
const deps = {
  owner: () => "p-owner",
  profileService: { isAdmin: () => false },
  plugins: {
    voiceDeclarations: () => [declaration],
    voiceQuery: async (id, queryId, query, caller) => { calls.push({ id, queryId, query, caller }); return { value: 1200, previous: 1100, delta: 100, pct: 9.1 }; },
  },
};
const ctx = { known, now: NOW, deps, data: {} };
const toolMap = async () => new Map((await dynamic(ctx)).map((tool) => [tool.name, tool]));

test("every declared link and query becomes a tool named from the manifest, with its params described to the model", async () => {
  const tools = await toolMap();
  assert.deepEqual([...tools.keys()], ["open_social_calendar", "open_social_overview", "social_figures"]);
  assert.match(tools.get("open_social_calendar").description, /Calendar.*also called: agenda/);
  assert.deepEqual(tools.get("social_figures").args, { project: "project name", metric: "followers|impressions", range: "{ days: N } or { from: YYYY-MM-DD, to: YYYY-MM-DD }" });
  assert.deepEqual(await dynamic({ ...ctx, deps: { ...deps, owner: () => null } }), []);
});

test("a link opens the plugin's view with checked params: project id, enum member, range as from/to/days", async () => {
  const tools = await toolMap();
  const outcome = await tools.get("open_social_overview").run({ project: "harbour", metric: "Followers", range: { days: 7 } });
  assert.deepEqual(outcome.action, { action: "view", view: "plugin:social/main", link: "overview", title: "Overview", in: "Social", params: { project: "p1", metric: "followers", from: "2026-12-14", to: "2026-12-21", days: "7" } });
  const calendar = await tools.get("open_social_calendar").run({ tab: "calendar" });
  assert.deepEqual(calendar.action.params, { tab: "calendar" });
});

test("a query is called with the same checked params and the person as caller; its answer reaches the model", async () => {
  const tools = await toolMap();
  const outcome = await tools.get("social_figures").run({ project: "Quivote", metric: "impressions", range: { from: "2026-12-01", to: "2026-12-08" } });
  assert.deepEqual(outcome.result, { value: 1200, previous: 1100, delta: 100, pct: 9.1 });
  assert.deepEqual(calls.at(-1), { id: "social", queryId: "figures", query: { project: "p2", metric: "impressions", from: "2026-12-01", to: "2026-12-08", days: "7" }, caller: { profileId: "p-owner", admin: false } });
});

test("bad params are refused before the plugin is called", async () => {
  const tools = await toolMap();
  const before = calls.length;
  const run = async (args) => (await tools.get("social_figures").run(args)).result.error;
  assert.match(await run({ metric: "followers", range: { days: 7 } }), /missing project/);
  assert.match(await run({ project: "zzzzzz", metric: "followers", range: { days: 7 } }), /no project named/);
  assert.match(await run({ project: "Harbor", metric: "revenue", range: { days: 7 } }), /must be one of followers, impressions/);
  assert.match(await run({ project: "Harbor", metric: "followers", range: "last week" }), /range must be/);
  assert.equal(calls.length, before);
  assert.deepEqual(resolveRange({ days: 0 }, NOW), null);
  assert.deepEqual(resolveRange({ from: "2026-12-10", to: "2026-12-01" }, NOW), null);
});

test("a plugin that fails gives the model an error, not an exception", async () => {
  const failing = { ...deps, plugins: { ...deps.plugins, voiceQuery: async () => { throw new Error("The plugin answered 502."); } } };
  const [tool] = (await dynamic({ ...ctx, deps: failing })).filter((item) => item.name === "social_figures");
  assert.deepEqual(await tool.run({ project: "Harbor", metric: "followers", range: { days: 7 } }), { result: { error: "The plugin answered 502." } });
});

test("end to end: the founder's Social sentences with a scripted model", async () => {
  const groups = await loadGroups();
  const replies = [
    { tool: "open_social_overview", args: { project: "Harbor", metric: "followers", range: { days: 7 } } },
    { tool: "social_figures", args: { project: "Harbor", metric: "followers", range: { days: 7 } } },
    { tool: "answer", args: { text: "Harbor a 1200 followers, +100 (+9,1 %) sur 7 jours.", sources: ["Social"] } },
  ];
  let index = 0;
  const assistant = new VoiceAssistant({ complete: async () => JSON.stringify(replies[index++]), groups, deps, data: {}, now: () => NOW });
  const actions = [];
  const result = await assistant.run("pour le projet Harbor, affiche-moi l'évolution du nombre de followers depuis 7 jours", { known, onAction: async (action) => { actions.push(action); } });
  assert.equal(actions[0].view, "plugin:social/main");
  assert.equal(actions[0].params.metric, "followers");
  assert.deepEqual(result, { text: "Harbor a 1200 followers, +100 (+9,1 %) sur 7 jours.", sources: ["Social"], tools: ["open_social_overview", "social_figures", "answer"] });
});

test("a link without params still names itself: the page knows where to go", async () => {
  const links = [{ id: "calendar", view: "main", title: "Calendar", params: { project: { type: "project", required: false } } }];
  const [tool] = await dynamic({ ...ctx, deps: { ...deps, plugins: { ...deps.plugins, voiceDeclarations: () => [{ ...declaration, links, queries: [] }] } } });
  assert.deepEqual((await tool.run({})).action, { action: "view", view: "plugin:social/main", link: "calendar", title: "Calendar", in: "Social", params: {} });
});

test("a query says which page shows its data: the link with the same id, with the filters it takes", async () => {
  const link = { id: "figures", view: "main", title: "Figures", params: { project: { type: "project", required: false }, range: { type: "range", required: false } } };
  const run = async (links) => (await dynamic({ ...ctx, deps: { ...deps, plugins: { ...deps.plugins, voiceDeclarations: () => [{ ...declaration, links }] } } })).find((tool) => tool.name === "social_figures").run({ project: "Harbor", metric: "followers", range: { days: 7 } });
  assert.deepEqual((await run([link])).page, { action: "view", view: "plugin:social/main", link: "figures", title: "Figures", in: "Social", params: { project: "p1", from: "2026-12-14", to: "2026-12-21", days: "7" } });
  assert.equal((await run(declaration.links)).page, undefined);
});
