// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { settle } from "./settle.js";

test("after a takeover, nothing that was waiting to go out goes on its own, and schedules missed are not caught up", async (t) => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-settle-"));
  t.after(() => fs.rm(data, { recursive: true, force: true }));
  const now = Date.parse("2026-12-28T12:00:00Z"), hour = 3_600_000;
  const write = async (name, value) => { await fs.mkdir(path.dirname(path.join(data, name)), { recursive: true }); await fs.writeFile(path.join(data, name), JSON.stringify(value)); };
  const read = async (name) => JSON.parse(await fs.readFile(path.join(data, name), "utf8"));
  await write("comments.json", { p: { cards: [{ id: "1", status: "ready", mode: "auto", network: "x", text: "auto", createdAt: now - hour }, { id: "2", status: "sending", network: "x", text: "half sent", createdAt: now - hour }, { id: "3", status: "ready", mode: "copy" }, { id: "4", status: "sent" }] } });
  await write("reminders.json", { once: { at: now - hour, repeat: "none", title: "Call" }, daily: { at: now - hour, repeat: "daily", title: "Water" }, later: { at: now + hour, repeat: "none", title: "Later" } });
  await write("workflows/state.json", { store: {}, runs: [{ id: "a", status: "running" }, { id: "b", status: "completed" }] });

  const before = await read("comments.json");
  let recorded = null;
  // The list is given out while every file is still as it was: a crash right after loses nothing.
  const held = await settle(data, { now: () => now, record: async (found) => { recorded = found.length; assert.deepEqual(await read("comments.json"), before); } });
  assert.equal(recorded, 5);
  assert.deepEqual(held.map((item) => item.kind).sort(), ["comment", "comment", "reminder", "reminder", "workflow"]);
  const [auto, sending, manual] = (await read("comments.json")).p.cards;
  assert.equal(auto.needsPerson, true, "an automatic comment waits for a person");
  assert.equal(sending.status, "unknown", "one being sent is checked before any second try");
  assert.equal(manual.needsPerson, undefined);
  const reminders = await read("reminders.json");
  assert.deepEqual(Object.keys(reminders).sort(), ["daily", "later"]);
  assert.ok(reminders.daily.at > now, "the next one, not the missed one");
  assert.deepEqual((await read("workflows/state.json")).runs.map((run) => run.status), ["failed", "completed"]);
  assert.deepEqual(await settle(data, { now: () => now }), [], "running it again after a crash changes nothing");
});
