// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost } from "../apps/site/functions/api/contact.js";

const SCHEMA = fs.readFileSync(new URL("../apps/site/contact-limits.sql", import.meta.url), "utf8");
const START = Date.UTC(2026, 11, 13, 12);
const HOUR = 3600_000;

// The part of the D1 interface the function uses, on a real SQLite.
function fakeD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(SCHEMA);
  const prepare = (sql) => ({
    bind: (...values) => ({
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
      run: async () => sqlite.prepare(sql).run(...values),
    }),
  });
  return { prepare, rows: () => sqlite.prepare("SELECT key, count FROM contact_limits ORDER BY key").all() };
}

function setup(t, env = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, options) => { sent.push({ url: String(url), body: options.body }); return new Response("{}", { status: 201 }); });
  const db = fakeD1();
  const full = { BREVO_API_KEY: "test-key", CONTACT_DB: db, ...env };
  const post = (ip, body = {}) => onRequestPost({
    env: full,
    request: new Request("https://getnoyau.com/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(ip ? { "CF-Connecting-IP": ip } : {}) },
      body: JSON.stringify({ name: "Sam", email: "sam@example.com", message: "Hello, a question.", ...body }),
    }),
  });
  return { db, env: full, post, sent };
}

test("one sender gets five messages a day, others are not affected", async (t) => {
  const { post, sent } = setup(t);
  for (let i = 0; i < 5; i++) assert.equal((await post("203.0.113.9")).status, 200);
  const refused = await post("203.0.113.9");
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /contact@getnoyau\.com/);
  assert.equal((await post("203.0.113.10")).status, 200);
  assert.equal(sent.length, 6);
  t.mock.timers.setTime(START + 23 * HOUR);
  assert.equal((await post("203.0.113.9")).status, 429);
  t.mock.timers.setTime(START + 24 * HOUR);
  assert.equal((await post("203.0.113.9")).status, 200);
});

test("the whole form stops at 100 messages a day and then writes nothing more", async (t) => {
  const { db, post, sent } = setup(t);
  for (let i = 0; i < 100; i++) assert.equal((await post(`198.51.100.${i}`)).status, 200);
  const before = db.rows();
  assert.equal((await post("203.0.113.9")).status, 429);
  assert.equal(sent.length, 100);
  assert.deepEqual(db.rows(), before);
  t.mock.timers.setTime(START + 24 * HOUR);
  assert.equal((await post("203.0.113.9")).status, 200);
  assert.equal(db.rows().length, 2, "counters of the previous day are removed");
});

test("refused forms do not use up the limit and addresses are not stored", async (t) => {
  const { db, post, sent } = setup(t);
  for (let i = 0; i < 10; i++) assert.equal((await post("203.0.113.9", { message: "short" })).status, 400);
  assert.equal((await post("203.0.113.9", { website: "x" })).status, 200);
  assert.deepEqual(db.rows(), []);
  assert.equal(sent.length, 0);
  assert.equal((await post("203.0.113.9")).status, 200);
  assert.equal(JSON.stringify(db.rows()).includes("203.0.113.9"), false);
});
