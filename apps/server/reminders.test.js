// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RemindersService, advance, nextAfter } from "./reminders.js";

const local = (y, m, d, h = 9, min = 0) => new Date(y, m - 1, d, h, min).getTime();

async function setup(overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reminders-"));
  let clock = local(2026, 11, 26, 9);
  const sent = [];
  const targets = new Map([["note:n-1", { title: "Plan de lancement Atlas", detail: "Carnet Atlas", url: "/?view=notes&note=n-1" }], ["todo:t-1", { title: "Relire la page tarifs", url: "/?view=todos&todo=t-1" }]]);
  const service = new RemindersService({
    dir, now: () => clock, log: { error() {} },
    resolveTarget: async (profileId, { kind, id }) => (profileId === "p-alex" ? targets.get(`${kind}:${id}`) || null : null),
    deliver: async (payload, profileId) => { sent.push({ payload, profileId }); return 1; },
    ...overrides,
  });
  await service.load();
  return { service, sent, targets, dir, setClock: (value) => { clock = value; } };
}

test("advance handles repeats and short months", () => {
  assert.equal(advance(local(2026, 11, 26), "daily"), local(2026, 11, 27));
  assert.equal(advance(local(2026, 11, 26), "weekly"), local(2026, 12, 3));
  assert.equal(advance(local(2026, 11, 27), "weekdays"), local(2026, 11, 30), "vendredi → lundi");
  assert.equal(advance(local(2026, 1, 31), "monthly"), local(2026, 2, 28));
  assert.equal(advance(local(2026, 2, 28), "monthly", 31), local(2026, 3, 31), "garde le jour d'ancrage");
  assert.equal(advance(local(2026, 12, 15), "monthly"), local(2027, 1, 15));
  assert.equal(advance(local(2026, 11, 26), "none"), null);
  assert.equal(nextAfter(local(2026, 11, 20), "daily", local(2026, 11, 26, 10)), local(2026, 11, 27));
});

test("create validates target, date and repeat", async () => {
  const { service } = await setup();
  await assert.rejects(service.create("p-alex", { target: { kind: "note", id: "n-x" }, at: local(2026, 11, 27) }), /Note not found/);
  await assert.rejects(service.create("p-sam", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 27) }), (error) => error.statusCode === 404);
  await assert.rejects(service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 25) }), /time has already passed/);
  await assert.rejects(service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 27), repeat: "hourly" }), /Unknown repeat/);
  await assert.rejects(service.create("p-alex", { target: { kind: "file", id: "n-1" }, at: local(2026, 11, 27) }), /Specify a note or a task/);
  const reminder = await service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: new Date(local(2026, 11, 27)).toISOString(), repeat: "weekly" });
  assert.equal(reminder.label, "Plan de lancement Atlas");
  assert.equal(reminder.profileId, undefined, "le profil ne sort pas");
  assert.equal(service.nextFor("p-alex", "note", "n-1"), local(2026, 11, 27));
  assert.equal(service.nextFor("p-sam", "note", "n-1"), null);
  assert.deepEqual(service.list("p-sam"), []);
  await assert.rejects(service.update("p-sam", reminder.id, { repeat: "daily" }), /Reminder not found/);
  assert.equal((await service.update("p-alex", reminder.id, { repeat: "daily" })).repeat, "daily");
});

test("tick fires once, feeds the inbox, pushes and reschedules repeats", async () => {
  const { service, sent, setClock } = await setup();
  const once = await service.create("p-alex", { target: { kind: "todo", id: "t-1" }, at: local(2026, 11, 26, 10) });
  const daily = await service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 26, 10), repeat: "daily", title: "Relire le plan" });
  assert.equal(await service.tick(), 0);
  setClock(local(2026, 11, 26, 10, 1));
  assert.equal(await service.tick(), 2);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].profileId, "p-alex");
  assert.ok(sent.some((entry) => entry.payload.title === "Relire le plan" && entry.payload.url === "/?view=notes&note=n-1"));
  assert.equal(service.list("p-alex").length, 1, "le rappel unique disparaît");
  assert.equal(service.list("p-alex")[0].id, daily.id);
  assert.equal(service.list("p-alex")[0].at, local(2026, 11, 27, 10));
  assert.ok(!service.list("p-alex").some((reminder) => reminder.id === once.id));
  const feed = service.feed("p-alex");
  assert.equal(feed.unread, 2);
  assert.equal(feed.items[0].kind, "reminder");
  assert.equal(await service.tick(), 0, "rien de plus avant demain");
});

test("missed repeats after downtime fire once then skip ahead", async () => {
  const { service, sent, setClock } = await setup();
  await service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 26, 10), repeat: "daily" });
  setClock(local(2026, 12, 3, 8));
  assert.equal(await service.tick(), 1);
  assert.equal(sent.length, 1);
  assert.equal(service.list("p-alex")[0].at, local(2026, 12, 3, 10));
});

test("a reminder whose target vanished is dropped silently", async () => {
  const { service, sent, targets, setClock } = await setup();
  await service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 26, 10) });
  targets.delete("note:n-1");
  setClock(local(2026, 11, 26, 11));
  assert.equal(await service.tick(), 0);
  assert.equal(sent.length, 0);
  assert.equal(service.list("p-alex").length, 0);
});

test("feed dedups by tag, marks read and dismisses per profile", async () => {
  const { service, sent } = await setup();
  const first = await service.notify("p-alex", { kind: "todo", title: "Tâche en retard", tag: "todo-t-1-overdue" });
  assert.ok(first);
  assert.equal(await service.notify("p-alex", { kind: "todo", title: "Tâche en retard", tag: "todo-t-1-overdue" }), null);
  await service.notify("p-alex", { kind: "info", title: "Sans push" }, { push: false });
  await service.notify("p-sam", { kind: "info", title: "Pour Sam" });
  assert.equal(sent.length, 2);
  assert.equal(service.feed("p-alex").unread, 2);
  assert.equal(service.feed("p-sam").unread, 1);
  assert.deepEqual(await service.markRead("p-alex", [first.id]), { changed: 1, unread: 1 });
  assert.equal((await service.markRead("p-alex")).unread, 0);
  assert.equal(service.feed("p-sam").unread, 1, "Sam n'est pas touché");
  assert.equal((await service.dismiss("p-alex", first.id)).removed, 1);
  await service.notify("p-alex", { kind: "info", title: "Nouveau" });
  assert.equal((await service.dismiss("p-alex")).removed, 1, "sans id : retire les lues");
  assert.equal(service.feed("p-alex").total, 1);
});

test("changes are persisted and notify listeners", async () => {
  const { service, dir } = await setup();
  const seen = [];
  service.onChange((profileId) => seen.push(profileId));
  await service.create("p-alex", { target: { kind: "note", id: "n-1" }, at: local(2026, 11, 28) });
  await service.notify("p-alex", { title: "Bonjour" }, { push: false });
  assert.deepEqual(seen, ["p-alex"]);
  const again = new RemindersService({ dir, now: () => local(2026, 11, 26), log: { error() {} } });
  await again.load();
  assert.equal(again.list("p-alex").length, 1);
  assert.equal(again.feed("p-alex").total, 1);
  await again.removeTarget("note", "n-1");
  await again.removeProfile("p-alex");
  assert.equal(again.list("p-alex").length, 0);
  assert.equal(again.feed("p-alex").total, 0);
});

test("only action and alert items ring, a group keeps one entry, read items clear after a day", async (t) => {
  const { service, sent, dir, setClock } = await setup();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await service.notify("p-alex", { kind: "agent", level: "info", title: "Atlas finished", group: "agent:a1" });
  assert.equal(sent.length, 0, "a result stays in-app");
  const waiting = await service.notify("p-alex", { kind: "agent", level: "action", title: "Atlas asks", group: "agent:a1", target: { kind: "session", id: "a1" } });
  assert.equal(service.feed("p-alex").total, 1, "the agent's new entry replaces its previous one");
  assert.deepEqual(sent[0].payload, { title: "Atlas asks", body: "", tag: "agent:a1", url: "/", kind: "waiting", sessionId: "a1" });
  await service.notify("p-alex", { kind: "team", level: "alert", title: "Cap reached" });
  await service.notify("p-alex", { kind: "plan", level: "bogus", title: "Unknown level rings" });
  assert.equal(sent.length, 3);
  await service.markRead("p-alex", [waiting.id]);
  setClock(local(2026, 11, 27, 10));
  await service.pruneFeed();
  assert.deepEqual(service.feed("p-alex").items.map((item) => item.title), ["Unknown level rings", "Cap reached"]);
  setClock(local(2026, 12, 4, 10));
  await service.pruneFeed();
  assert.equal(service.feed("p-alex").total, 0, "everything clears after a week");
});
