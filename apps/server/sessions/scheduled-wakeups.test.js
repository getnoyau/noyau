// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ScheduledWakeups, WakeupReader } from "./scheduled-wakeups.js";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const HOUR_MS = 3_600_000;
const result = (toolUseResult, atMs = NOW - HOUR_MS) => JSON.stringify({ type: "user", timestamp: new Date(atMs).toISOString(), toolUseResult });
const remove = (id) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "CronDelete", input: { id } }] } });
const isPending = (...lines) => {
  const reader = new WakeupReader();
  for (const line of lines) reader.add(line);
  return reader.isPending(NOW);
};

test("a wake-up still to come counts, a past, replaced or cancelled one does not", () => {
  assert.equal(isPending(), false);
  assert.equal(isPending(result({ scheduledFor: NOW + 1 })), true);
  assert.equal(isPending(result({ scheduledFor: NOW - 1 })), false);
  assert.equal(isPending(result({ scheduledFor: NOW + HOUR_MS }), result({ scheduledFor: 0, stopped: true })), false);
});

test("a single task counts until its time, a repeated one until its age limit or its deletion", () => {
  assert.equal(isPending(result({ id: "a", recurring: false, nextFireAt: NOW + HOUR_MS })), true);
  assert.equal(isPending(result({ id: "a", recurring: false, nextFireAt: NOW - 1 })), false);
  const repeated = result({ id: "b", recurring: true, nextFireAt: NOW - HOUR_MS / 2, maxAgeMs: 24 * HOUR_MS });
  assert.equal(isPending(repeated), true, "its first time is past, the next ones are not");
  assert.equal(isPending(result({ id: "b", recurring: true, nextFireAt: NOW - 40 * HOUR_MS, maxAgeMs: 24 * HOUR_MS }, NOW - 41 * HOUR_MS)), false);
  assert.equal(isPending(repeated, remove("b")), false);
  assert.equal(isPending(repeated, remove("other")), true);
});

test("words about a wake-up in a message are not a wake-up", () => {
  assert.equal(isPending(JSON.stringify({ type: "user", message: { content: `"scheduledFor": ${NOW + HOUR_MS}, "nextFireAt"` } }), "{\"scheduledFor\" broken"), false);
});

test("the file is read again when the conversation grew, and an unreadable one is an error", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-wakeups-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "thread.jsonl");
  const wakeups = new ScheduledWakeups();
  await assert.rejects(wakeups.isPending(file, NOW), { code: "ENOENT" });
  await fs.writeFile(file, `${result({ scheduledFor: NOW + HOUR_MS })}\n`);
  assert.equal(await wakeups.isPending(file, NOW), true);
  assert.equal(await wakeups.isPending(file, NOW + 2 * HOUR_MS), false, "the hour is compared at each call");
  await fs.appendFile(file, `${result({ id: "c", recurring: false, nextFireAt: NOW + 5 * HOUR_MS })}\n`);
  assert.equal(await wakeups.isPending(file, NOW + 2 * HOUR_MS), true);
});
