// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RemindersService } from "./reminders.js";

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
