// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { registerThreadRoutes, ThreadSettingsStore, normalizeThreadSettings, scratchDirectory } from "./thread-organization.js";

const NOW = Date.parse("2026-11-26T10:00:00Z");

function fakeApp() {
  const routes = {};
  const add = (method) => (url, handler) => { routes[`${method} ${url}`] = handler; };
  const call = (method, url, { params = {}, body = {} } = {}) => new Promise((resolve) => {
    const response = { json: (value) => resolve({ value }), status() { return response; } };
    routes[`${method} ${url}`]({ params, body, profile: { id: "p1" } }, response, (error) => resolve({ error }));
  });
  return { app: { get: add("GET"), post: add("POST"), put: add("PUT") }, call };
}

function fakeStore(data) {
  return { data, get: (id) => data[id] || null, all: () => data, async setMany(entries) { for (const [id, value] of entries) data[id] = value; } };
}

async function setup(data, statuses = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "threads-"));
  const settings = new ThreadSettingsStore(path.join(dir, "settings.json"));
  await settings.load();
  const store = fakeStore(data);
  const { app, call } = fakeApp();
  const tmux = { list: async () => Object.keys(data).map((id) => ({ id, managed: true, activityAt: data[id].activityAt })) };
  const threads = registerThreadRoutes(app, { store, tmux, owned: (profile, id) => id !== "foreign", visible: () => true, statusOf: async (session) => statuses[session.id] || { state: "available" }, settings, now: () => NOW });
  return { call, store, threads, settings, dir };
}

test("régler puis annuler restaure l'état précédent", async () => {
  const { call, store } = await setup({ a: { name: "A", favorite: true, threadRank: -2 } });
  const { value } = await call("POST", "/api/sessions/:id/thread", { params: { id: "a" }, body: { type: "settle" } });
  assert.equal(store.get("a").favorite, false);
  assert.ok(store.get("a").settledAt);
  assert.deepEqual(value.previous, { settledAt: null, snoozedUntil: null, snoozedAt: null, favorite: true });
  await call("POST", "/api/threads/organize", { body: { snapshots: { a: value.previous } } });
  assert.equal(store.get("a").favorite, true);
  assert.equal(store.get("a").settledAt, null);
  assert.equal(store.get("a").name, "A");
});

test("refuse un fil d'un autre profil et une pause dans le passé", async () => {
  const { call } = await setup({ a: {}, foreign: {} });
  assert.match((await call("POST", "/api/threads/organize", { body: { ids: ["a", "foreign"], action: { type: "settle" } } })).error.message, /lecture seule/);
  assert.match((await call("POST", "/api/sessions/:id/thread", { params: { id: "a" }, body: { type: "snooze", until: NOW - 5 } })).error.message, /heure à venir/);
});

test("balayage : réveil des pauses échues et règlement des fils inactifs", async () => {
  const old = new Date(NOW - 9 * 86_400_000).toISOString();
  const { threads, store } = await setup({
    snoozed: { snoozedUntil: new Date(NOW - 1).toISOString(), snoozedAt: old, activityAt: new Date(NOW).toISOString() },
    idle: { activityAt: old }, busy: { activityAt: old }, never: { activityAt: old, autoSettle: "never" },
  }, { busy: { state: "working" } });
  const result = await threads.sweep();
  assert.deepEqual(result, { woken: ["snoozed"], settled: ["idle"] });
  assert.equal(store.get("snoozed").snoozedUntil, null);
  assert.equal(store.get("idle").settledBy, "auto");
});

test("réglages bornés et dossier brouillon", async () => {
  const { call, dir } = await setup({});
  const { value } = await call("PUT", "/api/thread-settings", { body: { autoSettleDays: 999, snoozePresets: ["2 heures", "2 h", " ", "demain 8:00", "n'importe quoi"] } });
  assert.deepEqual(value.settings, { autoSettleDays: 365, snoozePresets: ["2 h", "tomorrow 8:00"], workingSection: true });
  assert.equal(normalizeThreadSettings({ autoSettleDays: -3 }).autoSettleDays, 0);
  const folder = await scratchDirectory(dir, "Idée rapide !", new Date(NOW), () => 0.5);
  assert.match(path.basename(folder), /^2026-11-26-idee-rapide-[0-9a-z]{4}$/);
  assert.ok((await fs.stat(folder)).isDirectory());
});
