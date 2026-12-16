// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoRouter, demoHeavy, demoRequested, heavyDemoData } from "./demo-mode.js";
import { demoData } from "./demo-data.js";
import { DEMO_TABLES, inEnglish } from "./demo-english.js";

const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }; };

test("demoRequested remembers ?demo=1 and clears on ?demo=0", () => {
  const storage = memory();
  assert.equal(demoRequested("", storage), false);
  assert.equal(demoRequested("?demo=1", storage), true);
  assert.equal(demoRequested("", storage), true);
  assert.equal(demoRequested("?demo=0", storage), false);
});

test("demo data is fictional and consistent", () => {
  const data = demoData(0);
  assert.deepEqual(data.projects.map((p) => p.name), ["Atlas", "Orbit", "Helix", "Lumen"]);
  const ids = new Set(data.projects.map((p) => p.id));
  for (const session of data.sessions) assert.ok(session.projectId === null || ids.has(session.projectId), session.id);
  for (const item of data.inbox) assert.ok(data.sessions.some((s) => s.id === item.sessionId));
});

test("router serves sessions and appends sent messages to the conversation", () => {
  const data = demoData(0);
  const route = createDemoRouter(data, () => 5);
  const { sessions } = route("GET", "/api/sessions");
  assert.deepEqual(sessions.map(({ id }) => id), data.sessions.map(({ id }) => id));
  assert.deepEqual(sessions.filter(({ core }) => core).map(({ id }) => id), ["demo-noyau"]);
  assert.equal(route("GET", "/api/auth/session").authenticated, true);
  assert.equal(route("POST", "/api/auth/biometric/session", "{}").profile.id, data.profile.id);
  const before = route("GET", "/api/sessions/demo-atlas-tests/conversation?limit=50").messages.length;
  route("POST", "/api/sessions/demo-atlas-tests/send", JSON.stringify({ text: "Oui, rembourse-les." }));
  const after = route("GET", "/api/sessions/demo-atlas-tests/conversation?limit=50").messages;
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1).text, "Oui, rembourse-les.");
});

test("router applies thread organization and undo in memory", () => {
  const route = createDemoRouter(demoData(0), () => 1_000);
  const { results } = route("POST", "/api/threads/organize", JSON.stringify({ ids: ["demo-atlas-a11y"], action: { type: "settle" } }));
  assert.equal(results.length, 1);
  assert.ok(route("GET", "/api/sessions").sessions.find((s) => s.id === "demo-atlas-a11y").settledAt);
  route("POST", "/api/threads/organize", JSON.stringify({ snapshots: { "demo-atlas-a11y": results[0].previous } }));
  assert.equal(route("GET", "/api/sessions").sessions.find((s) => s.id === "demo-atlas-a11y").settledAt ?? null, null);
});

test("router serves a consistent agent map for each demo project", () => {
  const route = createDemoRouter();
  const map = route("GET", "/api/map?project=atlas&window=24h");
  assert.equal(map.project.id, "atlas");
  const ids = new Set(map.nodes.map((node) => node.id));
  assert.ok(map.nodes.some((node) => node.type === "agent"));
  assert.ok(map.links.every((link) => ids.has(link.source) && ids.has(link.target)));
  const exchanges = route("GET", "/api/map/exchanges?project=atlas").exchanges;
  assert.ok(exchanges.length > 0);
  assert.ok(exchanges.every((item) => item.projectId === "atlas" && ids.has(`agent:${item.toId}`)));
});

test("demo router serves the fictional git repository", async () => {
  const { createDemoRouter } = await import("./demo-mode.js");
  const route = createDemoRouter(undefined, () => Date.parse("2026-11-26T12:00:00Z"));
  assert.equal(route("GET", "/api/sessions/s1/changes?summary=1").repo, true);
  const diff = route("GET", "/api/sessions/s1/git/diff?source=turn&ref=all");
  assert.equal(diff.turn.all, true);
  assert.ok(diff.files.length >= 3);
  assert.ok(Date.parse(diff.turns.at(-1).at) <= Date.parse("2026-11-26T12:00:00Z"));
  assert.equal(route("POST", "/api/sessions/s1/git/ship", JSON.stringify({ subject: "x", push: true })).push.pushed, true);
});

test("router completes and deletes todos in memory", () => {
  const route = createDemoRouter(demoData(), () => 1000);
  const [first] = route("GET", "/api/todos").todos;
  const done = route("PATCH", `/api/todos/${first.id}`, JSON.stringify({ status: "done" }));
  assert.equal(done.todos.find((item) => item.id === first.id).status, "done");
  const left = route("DELETE", `/api/todos/${first.id}`);
  assert.equal(left.todos.some((item) => item.id === first.id), false);
});

test("router keeps a fictional notification feed with read and remove", () => {
  const route = createDemoRouter(demoData(), () => 10_000_000);
  const feed = route("GET", "/api/notifications/feed?limit=60");
  assert.equal(feed.unread, 3);
  assert.equal(route("POST", "/api/notifications/feed/read", JSON.stringify({ ids: ["demo-feed-1"] })).unread, 2);
  assert.equal(route("DELETE", "/api/notifications/feed/demo-feed-3").items.some((item) => item.id === "demo-feed-3"), false);
});

test("router serves the setup assistant state and remembers the phone once", () => {
  const route = createDemoRouter(demoData(0), () => Date.UTC(2026, 10, 27));
  const status = route("GET", "/api/setup/status");
  // Codex still to connect: the demo shows the guided sign-in; once done, the status follows.
  assert.deepEqual(status.agents.map((agent) => agent.signedIn), [true, false, false]);
  const { login } = route("POST", "/api/setup/accounts/codex/main/login");
  assert.equal(login.state, "starting");
  for (let poll = 0; poll < 6; poll += 1) route("GET", "/api/setup/accounts/codex/main/login");
  assert.equal(route("GET", "/api/setup/status").agents[1].signedIn, true);
  assert.equal(status.phoneSeenAt, null);
  const { phoneSeenAt } = route("POST", "/api/setup/phone-seen");
  assert.equal(phoneSeenAt, "2026-11-27T00:00:00.000Z");
  assert.equal(route("GET", "/api/setup/status").phoneSeenAt, phoneSeenAt);
});

test("?demo=empty: first install, with no engine, project or agent", async () => {
  const { demoEmpty, emptyDemoData } = await import("./demo-mode.js");
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  assert.equal(demoRequested("?demo=empty", storage), true);
  assert.equal(demoEmpty(storage), true);
  assert.equal(demoRequested("", storage), true);
  const route = createDemoRouter(emptyDemoData(demoData()));
  const state = route("GET", "/api/sessions");
  assert.deepEqual(state.sessions, []);
  assert.equal(state.assistants.claude, false);
  assert.equal(demoRequested("?demo=0", storage), false);
});

test("static demo build forces demo mode whatever the URL", () => {
  assert.equal(demoRequested("?demo=0", memory(), true), true);
});

test("demo story: switch at quota is visible and the shared memory survives the engine change", async () => {
  const route = createDemoRouter(demoData(0), () => 1_000_000_000);
  const conversation = await route("GET", "/api/sessions/demo-helix-api/conversation");
  assert.ok(conversation.messages.some((message) => /Quota Claude atteint/.test(message.text)));
  assert.deepEqual(conversation.contextEvents.map((event) => [event.from, event.to]), [["claude", "codex"]]);
  const memoryState = await route("GET", "/api/agent-tools/agents/demo-helix-api/memory");
  assert.match(memoryState.text, /claude → codex/);
  const history = await route("GET", "/api/agent-tools/agents/demo-helix-api/memory/history");
  assert.equal(history.versions[0].assistant, "codex");
  assert.equal(history.versions.at(-1).assistant, "claude");
  assert.equal((await route("GET", "/api/sessions/demo-helix-api/engine-options")).current.label, "GPT-5.5");
  assert.equal((await route("GET", "/api/sessions/demo-atlas-checkout/engine-options")).current.label, "Opus 5.5");
});

test("demo: the gateway answers with complete shapes (the Settings screen does not crash)", () => {
  const route = createDemoRouter(demoData(0), () => 1_000_000_000);
  assert.deepEqual(route("GET", "/api/gateway/status").models, []);
  assert.deepEqual(route("GET", "/api/gateway/keys").keys, []);
  const overview = route("GET", "/api/gateway/admin/overview");
  assert.deepEqual([overview.providers, overview.keys, overview.policy.profiles], [[], [], {}]);
});

test("?demo=heavy adds long names and many records with consistent links", () => {
  const storage = new Map([["noyau:demo", "heavy"]]);
  assert.equal(demoHeavy({ getItem: (key) => storage.get(key) ?? null }), true);
  assert.equal(demoHeavy({ getItem: () => "1" }), false);
  const base = demoData();
  const heavy = heavyDemoData(base);
  assert.ok(heavy.sessions.length >= base.sessions.length + 36);
  assert.ok(heavy.todos.length >= base.todos.length + 40);
  assert.ok(heavy.projects.length >= base.projects.length + 8);
  assert.ok(heavy.sessions.some((session) => session.name.length > 70), "au moins un nom très long");
  const projectIds = new Set(heavy.projects.map((project) => project.id));
  assert.ok(heavy.sessions.every((session) => !session.projectId || projectIds.has(session.projectId)));
  assert.ok(heavy.todos.every((todo) => !todo.projectId || projectIds.has(todo.projectId)));
  assert.equal(new Set(heavy.sessions.map((session) => session.id)).size, heavy.sessions.length);
  assert.equal(heavy.todoFolders.filter((folder) => !folder.parentId).length, heavy.projects.length);
  const folderIds = new Set(heavy.todoFolders.map((folder) => folder.id));
  assert.ok(heavy.todoFolders.every((folder) => !folder.parentId || folderIds.has(folder.parentId)), "sous-dossiers rattachés");
  assert.ok(heavy.todos.every((todo) => !todo.folderId || folderIds.has(todo.folderId)));
});

test("launching a team creates grouped agents, a team and its tasks on the board", async () => {
  const { setDemoScene } = await import("./map-demo.js");
  let clock = 1_000_000;
  const route = createDemoRouter(demoData(clock), () => clock);
  const result = route("POST", "/api/agent-tools/team", JSON.stringify({ topic: "Réservation en un clic", projectId: "atlas", assistant: "claude", capPercent: 10,
    members: [{ name: "Front", task: "UI" }, { name: "Tests", task: "QA", assistant: "codex" }, { name: "Revue", task: "Review" }] }));
  assert.equal(result.agents.length, 3);
  const team = route("GET", "/api/sessions").sessions.filter((session) => session.team?.id === "demo-team");
  assert.deepEqual(team.map((session) => [session.name, session.assistant]), [["Front", "claude"], ["Tests", "codex"], ["Revue", "claude"]]);
  assert.equal(route("GET", "/api/teams?projectId=atlas").teams[0].capPercent, 10);
  assert.equal(route("GET", "/api/teams?projectId=orbit").teams.length, 0);
  const task = () => route("GET", "/api/todos").todos.find((todo) => todo.id === "demo-team-b7c4");
  assert.equal(task().status, "todo");
  setDemoScene("team", clock);
  clock += 3_000;
  assert.equal(task().status, "review");
  assert.equal(task().takenBy, "Front");
  clock += 3_000;
  assert.equal(task().status, "done");
  assert.equal(task().comments.length, 2);
  setDemoScene(null);
});

test("router fills the quota stats window for every period and engine", () => {
  const at = Date.parse("2026-12-02T15:00:00");
  const route = createDemoRouter(demoData(at), () => at);
  for (const query of ["period=24h", "period=7d", "period=30d", "from=2026-11-20&to=2026-11-25"]) {
    const stats = route("GET", `/api/quota-stats?${query}`);
    assert.equal(stats.status, "ok", query);
    for (const id of ["claude", "codex", "antigravity"]) {
      const provider = stats.providers[id];
      assert.ok(provider.rows.length > 0 && provider.totals.fresh > 0, `${query} ${id}`);
      assert.ok(Object.keys(provider.daily).length >= 2, `${query} ${id} daily`);
      const parts = Object.values(provider.attribution).reduce((sum, value) => sum + value, 0);
      assert.ok(Math.abs(parts - provider.totals.fresh) < 5, `${query} ${id} attribution`);
    }
  }
  assert.ok(route("GET", "/api/quota-stats?period=30d").providers.claude.rows.some((row) => row.deleted));
  assert.ok(!route("GET", "/api/quota-stats?period=24h").providers.claude.rows.some((row) => row.deleted));
});

test("router serves Orbit tracking boards and records a decision", () => {
  const route = createDemoRouter(demoData(0), () => 0);
  const list = route("GET", "/api/projects/orbit/tracking");
  assert.equal(list.boards.length, 2);
  assert.equal(list.waiting.length, 3);
  const board = route("GET", "/api/projects/orbit/tracking/launch");
  assert.ok(board.kpis.length >= 3 && board.items.length > 8 && board.reports.length > 0 && board.objective);
  assert.equal(list.boards[0].counts.waiting, board.items.filter((item) => item.column === "waiting").length);
  route("POST", "/api/projects/orbit/tracking/launch/items/pricing/decision", JSON.stringify({ decision: "go", note: "Ok" }));
  assert.equal(route("GET", "/api/projects/orbit/tracking").waiting.length, 2);
  assert.equal(route("GET", "/api/projects/orbit/tracking/launch").items.find((item) => item.id === "pricing").decision.value, "go");
  assert.deepEqual(route("GET", "/api/projects/atlas/tracking"), {});
});

test("demo content is translated into every UI language, not left in English", () => {
  const english = Object.keys(DEMO_TABLES.en);
  for (const language of ["es", "de"]) {
    const table = DEMO_TABLES[language];
    assert.deepEqual(english.filter((key) => !Object.hasOwn(table, key)), [], `${language}: missing demo strings`);
    assert.deepEqual(Object.keys(table).filter((key) => !Object.hasOwn(DEMO_TABLES.en, key)), [], `${language}: unknown demo strings`);
    for (const key of english) assert.ok(table[key].trim(), `${language}: empty value for ${key}`);
  }
  const descriptions = (language) => inEnglish(demoData(0).projects, language).map((project) => project.description);
  assert.deepEqual(descriptions("en"), ["Booking mobile app", "SaaS website and dashboard", "Data pipeline and API", "Marketing and content"]);
  assert.deepEqual(descriptions("es"), ["App móvil de reservas", "Web y panel SaaS", "Pipeline de datos y API", "Marketing y contenidos"]);
  assert.deepEqual(descriptions("de"), ["Mobile Buchungs-App", "SaaS-Website und Dashboard", "Datenpipeline und API", "Marketing und Inhalte"]);
  // Agent states are shown as is on the home: none may stay in French.
  const french = new Set(demoData(0).sessions.map((session) => session.agentStatus.label).filter((label) => label !== "Waiting for you"));
  for (const label of french) for (const language of ["en", "es", "de"]) assert.ok(Object.hasOwn(DEMO_TABLES[language], label), `${language}: untranslated agent state ${label}`);
  assert.equal(inEnglish("Texte absent", "es"), "Texte absent");
});

test("router answers plugin contributions and the catalogue with no plugin, and an unknown plugin with a 404", () => {
  const route = createDemoRouter(demoData(0), () => 5);
  assert.deepEqual(route("GET", "/api/plugins/contributions"), { plugins: [] });
  assert.deepEqual(route("GET", "/api/plugins/catalog"), { plugins: [] });
  assert.throws(() => route("PATCH", "/api/plugins/nope", JSON.stringify({ enabled: false })), (error) => error.status === 404);
});
