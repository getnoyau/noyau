// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { loadGroups, loadSources } from "./registry.js";
import { occurrences, nextOccurrence } from "./_agenda.js";

const groups = await loadGroups();
const tool = (name) => groups.flatMap((group) => group.tools).find((item) => item.name === name);
const NOW = new Date("2026-12-21T10:00:00");
const at = (text) => new Date(text).getTime();
const known = { agents: [], projects: [{ id: "p1", name: "Harbor" }, { id: "p2", name: "Quivote" }], pages: [] };
const data = {
  tasks: async () => [
    { text: "Call Paul", dueDate: "2026-12-20", status: "todo", projectId: "p1" },
    { text: "Send invoice", dueDate: "2026-12-22", status: "todo", projectId: "p2" },
    { text: "Write notes", dueDate: "2026-12-22", status: "done", projectId: "p2" },
    { text: "Ship build", dueDate: "2026-12-28", status: "todo", projectId: "p1" },
    { text: "Filed report", dueDate: "2026-12-10", status: "done", completedAt: at("2026-12-20T16:00:00"), projectId: "p1" },
    { text: "Someday", dueDate: null, status: "todo", projectId: null },
  ],
  reminders: async () => [
    { title: "Dentist", at: at("2026-12-22T09:00:00"), repeat: "none" },
    { title: "Standup", at: at("2026-12-21T11:00:00"), repeat: "daily" },
  ],
  automations: async () => [
    { name: "Weekly digest", enabled: true, project: "Harbor", trigger: { type: "cron", cron: "0 8 * * 1" }, scheduleLabel: "Mondays 08:00", nextRunAt: at("2026-12-28T08:00:00"), runs: [{ at: at("2026-12-20T08:00:00"), status: "ok" }, { at: at("2026-12-14T08:00:00"), status: "ok" }] },
    { name: "Reminder agent", enabled: true, project: "Quivote", trigger: { type: "once", at: at("2026-12-22T14:00:00") }, nextRunAt: at("2026-12-22T14:00:00"), runs: [] },
    { name: "Hook", enabled: true, project: "Harbor", trigger: { type: "webhook" }, nextRunAt: null, runs: [] },
  ],
  playbookRuns: async () => [{ title: "Launch", project: "Harbor", projectId: "p1", startedAt: at("2026-12-20T09:00:00"), steps: [{ title: "Pick a name", at: at("2026-12-20T10:30:00") }] }],
  plannedPosts: async () => ({ available: true, posts: [{ title: "Launch post", at: "2026-12-22T12:00:00", project: "Harbor", network: "x" }, { title: "Far post", at: "2026-12-30", project: "Quivote" }] }),
};
const ask = (args, extra = {}) => tool("agenda_list").run(args, { known, now: NOW, language: "en", data: { ...data, ...extra } }).then((out) => out.result);
const titles = (result, label) => (result.sources.find((entry) => entry.source === label)?.items || []).map((item) => item.title);

test("a day lists every source with its date, and names the empty ones", async () => {
  const result = await ask({ from: "2026-12-22" });
  assert.equal(result.weekday, "Tuesday");
  assert.equal(result.tense, "future");
  assert.deepEqual(titles(result, "Tasks"), ["Send invoice", "Write notes"]);
  assert.deepEqual(titles(result, "Reminders"), ["Dentist", "Standup"]);
  assert.deepEqual(titles(result, "Automations"), ["Reminder agent"]);
  assert.deepEqual(titles(result, "Social planned posts"), ["Launch post"]);
  assert.deepEqual(result.empty, ["Playbook runs"]);
});

test("a past day reads what ran and what was done", async () => {
  const result = await ask({ from: "2026-12-20" });
  assert.equal(result.tense, "past");
  assert.deepEqual(titles(result, "Tasks"), ["Call Paul", "Filed report"]);
  assert.equal(result.sources.find((entry) => entry.source === "Tasks").items[0].state, "overdue");
  assert.deepEqual(result.sources.find((entry) => entry.source === "Automations").items.map((item) => [item.title, item.state, item.time]), [["Weekly digest", "ran", "08:00"]]);
  assert.deepEqual(titles(result, "Playbook runs"), ["Launch", "Launch: Pick a name"]);
});

test("a range expands repeating reminders and cron automations and clips to the 62-day cap", async () => {
  const week = await ask({ from: "2026-12-21", to: "2026-12-27" });
  assert.equal(titles(week, "Reminders").filter((title) => title === "Standup").length, 7);
  assert.deepEqual(titles(week, "Automations"), ["Reminder agent"]);
  const next = await ask({ from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(titles(next, "Automations"), ["Weekly digest"]);
  assert.equal(next.sources.find((entry) => entry.source === "Tasks").items[0].title, "Ship build");
  const long = await ask({ from: "2026-12-21", to: "2028-01-01" });
  assert.equal(long.clippedTo, "2027-02-20");
});

test("a project filter keeps only its items, and an unknown project is refused", async () => {
  const result = await ask({ from: "2026-12-20", to: "2026-12-30", project: "Harbor" });
  assert.deepEqual(titles(result, "Tasks"), ["Call Paul", "Filed report", "Ship build"]);
  assert.deepEqual(titles(result, "Social planned posts"), ["Launch post"]);
  assert.ok(!result.sources.some((entry) => entry.source === "Reminders"));
  assert.match((await ask({ from: "2026-12-22", project: "Nowhere" })).error, /no project/);
});

test("a source that cannot be read, or a plugin without the planned query, is reported unavailable, not empty", async () => {
  const result = await ask({ from: "2026-12-22" }, { plannedPosts: async () => ({ available: false, posts: [] }), tasks: async () => { throw new Error("down"); } });
  assert.deepEqual(result.unavailable, ["Tasks", "Social planned posts"]);
  assert.ok(!result.empty.includes("Tasks"));
});

test("automations_next gives the next occurrence per project, webhooks have none", async () => {
  const out = (await tool("automations_next").run({ project: "Harbor" }, { known, now: NOW, data })).result;
  const digest = out.automations.find((entry) => entry.name === "Weekly digest");
  assert.deepEqual(digest.next, { date: "2026-12-28", time: "08:00", weekday: "Monday" });
  assert.equal(out.automations.find((entry) => entry.name === "Hook").next, null);
  assert.ok(!out.automations.some((entry) => entry.name === "Reminder agent"));
});

test("occurrences: every-N-minutes steps from the next run, past days only show history, disabled ones nothing", () => {
  const every = { enabled: true, trigger: { type: "every", everyMinutes: 720 }, nextRunAt: at("2026-12-21T12:00:00"), runs: [] };
  assert.equal(occurrences(every, at("2026-12-22T00:00:00"), at("2026-12-23T00:00:00"), NOW.getTime()).length, 2);
  assert.equal(occurrences({ ...every, enabled: false }, at("2026-12-22T00:00:00"), at("2026-12-23T00:00:00"), NOW.getTime()).length, 0);
  assert.equal(nextOccurrence({ enabled: true, trigger: { type: "cron", cron: "0 8 * * 1" } }, NOW.getTime()), at("2026-12-28T08:00:00"));
});

test("the sources read the owner's items only and return [] without an owner", async () => {
  const task = { id: "a1", name: "Digest", enabled: true, destination: { project: "Harbor" }, trigger: { type: "once", at: 1 }, scheduleLabel: "once", nextRunAt: 1, runs: [{ at: 5, status: "ok", thread: { id: "secret-thread" } }] };
  const calls = [];
  const deps = (owner) => ({
    owner: () => owner, automations: () => ({ list: (profile) => { calls.push(profile); return [task]; } }),
    projects: { all: () => ({ p1: { name: "Harbor" }, p2: { name: "Hidden" } }) }, projectVisible: (_profile, id) => id === "p1",
    playbooks: () => ({ runsOf: (id) => (id === "p1" ? [{ id: "r1", playbookId: "launch", status: "active", startedAt: 3, updatedAt: 4, steps: { s1: { state: "done", at: 4, note: "private" }, s2: { state: "todo" } } }] : [{ id: "r2" }]), book: () => ({ title: "Launch", steps: [{ id: "s1", title: "Pick a name" }] }) }),
    plugins: { list: () => ({ plugins: [{ id: "social", enabled: true, name: "Social" }] }), entry: () => ({ manifest: { contributes: { voice: { queries: [{ id: "planned", route: "GET /voice/planned", params: { date: "date", project: "project?" } }] } } } }), invoke: async (_id, _kind, _name, input) => ({ body: { posts: [{ title: `Post ${input.query.date}`, at: input.query.date }] } }) },
  });
  const live = await loadSources(deps("me"));
  assert.deepEqual(calls, []);
  const rows = await live.automations();
  assert.deepEqual(calls, ["me"]);
  assert.deepEqual(rows[0].runs, [{ at: 5, status: "ok" }]);
  assert.equal(JSON.stringify(rows).includes("secret-thread"), false);
  const runs = await live.playbookRuns();
  assert.deepEqual(runs.map((run) => [run.title, run.project, run.steps.map((step) => step.title)]), [["Launch", "Harbor", ["Pick a name"]]]);
  assert.equal(JSON.stringify(runs).includes("private"), false);
  const planned = await live.plannedPosts({ from: "2026-12-22", to: "2026-12-23" });
  assert.equal(planned.available, true);
  assert.deepEqual(planned.posts.map((post) => post.title), ["Post 2026-12-22", "Post 2026-12-23"]);
  const nobody = await loadSources(deps(null));
  assert.deepEqual([await nobody.automations(), await nobody.playbookRuns()], [[], []]);
  assert.deepEqual(await nobody.plannedPosts({ from: "2026-12-22", to: "2026-12-22" }), { available: false, posts: [] });
});
