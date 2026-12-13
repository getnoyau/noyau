// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPost } from "../apps/site/functions/api/contact.js";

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

test("messages sent at the same time are all counted", async (t) => {
  const { post, sent } = setup(t);
  const statuses = (await Promise.all(Array.from({ length: 12 }, () => post("203.0.113.9")))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 5);
  assert.equal(sent.length, 5);
});

test("one IPv6 network counts as one sender, however it is written", async (t) => {
  const { post } = setup(t);
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:aaaa::1", "2001:0DB8:1:2:3:4:5:6", "2001:db8:1:2::9", "2001:db8:1:2:b::"]) assert.equal((await post(ip)).status, 200, ip);
  assert.equal((await post("2001:db8:1:2:c::1")).status, 429);
  assert.equal((await post("2001:db8:1:3::1")).status, 200);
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

test("a request without an address is limited too", async (t) => {
  const { post } = setup(t);
  for (let i = 0; i < 5; i++) assert.equal((await post(null)).status, 200);
  assert.equal((await post(null)).status, 429);
});

test("nothing is sent when messages cannot be counted", async (t) => {
  const broken = { prepare() { throw new Error("D1 down"); } };
  for (const CONTACT_DB of [undefined, broken]) {
    await t.test(CONTACT_DB ? "database error" : "no database", async (t) => {
      const { env, post, sent } = setup(t, { CONTACT_DB });
      const res = await post("203.0.113.9");
      assert.equal(res.status, 503);
      assert.match((await res.json()).error, /contact@getnoyau\.com/);
      assert.equal(sent.length, 0);
      assert.equal((await (await onRequestGet({ env })).json()).configured, Boolean(CONTACT_DB));
    });
  }
});
