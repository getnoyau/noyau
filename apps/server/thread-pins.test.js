// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { registerThreadRoutes, ThreadSettingsStore } from "./thread-organization.js";
import { ThreadPinStore } from "./thread-pins.js";

const app = { get() {}, post() {}, put() {} };

async function setup(t, data, { owned = () => true, visible = () => true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "thread-pins-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settings = new ThreadSettingsStore(path.join(dir, "settings.json"));
  const pins = await new ThreadPinStore(path.join(dir, "pins.json")).load();
  const store = { get: (id) => data[id] || null, all: () => data, async setMany(entries) { for (const [id, value] of entries) data[id] = value; } };
  const { organize } = registerThreadRoutes(app, { store, tmux: { list: async () => [] }, owned, visible, statusOf: async () => null, settings, pins, now: () => Date.parse("2026-11-30T10:00:00Z") });
  return { organize, pins, dir };
}

test("each viewer pins a shared session for themselves; the owner's pins never leak", async (t) => {
  const data = { shared: { profileId: "alex", agentId: "agent-shared", favorite: true, threadRank: -3 } };
  const { organize, pins, dir } = await setup(t, data);
  assert.deepEqual(pins.view("sam", "shared", data.shared), { favorite: false, threadRank: null }, "an existing pin belongs to the owner");
  assert.deepEqual(pins.view("alex", "shared", data.shared), { favorite: true, threadRank: -3 });

  const [pinned] = await organize("sam", ["shared"], { type: "pin" });
  assert.equal(pinned.thread.favorite, true);
  assert.equal(pinned.previous.favorite, false, "undo restores sam's own state");
  assert.deepEqual([data.shared.favorite, data.shared.threadRank], [true, -3], "the owner's pin is untouched");
  await organize("alex", ["shared"], { type: "unpin" });
  assert.equal(pins.view("sam", "shared", data.shared).favorite, true, "the owner's unpin leaves sam's pin");
  assert.equal(data.shared.favorite, false);

  const reloaded = await new ThreadPinStore(path.join(dir, "pins.json")).load();
  assert.equal(reloaded.view("sam", "shared-2", { ...data.shared, profileId: "alex" }).favorite, true, "keyed by agent, so it survives an engine switch");
  await organize("sam", ["shared"], { type: "unpin" });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "pins.json"), "utf8")), {}, "an unpinned entry is dropped");
});

test("settling a shared session stays shared while its pin stays personal", async (t) => {
  const data = { shared: { profileId: "alex", favorite: true, threadRank: -1 } };
  const { organize, pins } = await setup(t, data);
  await organize("sam", ["shared"], { type: "pin" });
  await organize("sam", ["shared"], { type: "settle" });
  assert.ok(data.shared.settledAt, "settled for everyone");
  assert.equal(data.shared.favorite, true, "the owner's pin survives sam settling it");
  assert.equal(pins.view("sam", "shared", data.shared).favorite, false);
});

test("a read-only viewer pins for themselves but cannot settle, and an unseen session stays unknown", async (t) => {
  const data = { shared: { profileId: "alex" }, hidden: { profileId: "alex" } };
  const { organize, pins } = await setup(t, data, { owned: () => false, visible: (_profile, id) => id === "shared" });
  await organize("kim", ["shared"], { type: "pin" });
  assert.equal(pins.view("kim", "shared", data.shared).favorite, true);
  await assert.rejects(organize("kim", ["shared"], { type: "settle" }), (error) => error.statusCode === 403);
  assert.equal(data.shared.settledAt, undefined);
  await assert.rejects(organize("kim", ["hidden"], { type: "pin" }), (error) => error.statusCode === 404);
});
