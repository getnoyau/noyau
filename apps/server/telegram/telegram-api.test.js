// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { RateGate, TelegramApi, TelegramError } from "./telegram-api.js";
import { startFakeTelegram } from "./fake-telegram.js";

test("429 waits for retry_after, 5xx backs off, 4xx is not retried", async (t) => {
  const fake = await startFakeTelegram();
  t.after(() => fake.close());
  const waits = [];
  const api = new TelegramApi({ token: fake.token, baseUrl: fake.baseUrl, sleep: async (ms) => { waits.push(ms); }, gate: new RateGate({ perKeyMs: 0, globalMs: 0 }) });
  fake.fail("sendMessage", 429, { retryAfter: 3 });
  fake.fail("sendMessage", 502);
  const sent = await api.call("sendMessage", { chat_id: 1, text: "hi" });
  assert.ok(sent.message_id);
  assert.equal(waits[0], 3000);
  assert.ok(waits[1] >= 1500 && waits[1] <= 2500, `backoff ${waits[1]}`);
  fake.fail("sendMessage", 400, { description: "Bad Request: chat not found" });
  await assert.rejects(api.call("sendMessage", { chat_id: 1, text: "hi" }), (error) => error instanceof TelegramError && error.code === 400);
  assert.equal(waits.length, 2);
});

test("a server that keeps failing gives up after the retries", async (t) => {
  const fake = await startFakeTelegram();
  t.after(() => fake.close());
  const api = new TelegramApi({ token: fake.token, baseUrl: fake.baseUrl, sleep: async () => {}, maxRetries: 2 });
  fake.fail("getMe", 500, { times: 5 });
  await assert.rejects(api.call("getMe"), /Failure/);
  assert.equal(fake.calls.filter((call) => call.method === "getMe").length, 3);
});

test("the bot token never appears in an error", async () => {
  const token = "999999:SECRETsecretSECRETsecretSECRET12345";
  const api = new TelegramApi({ token, fetchFn: async (url) => { throw new TypeError(`fetch failed for ${url}`); }, sleep: async () => {}, maxRetries: 0 });
  const error = await api.call("getMe").catch((failure) => failure);
  assert.ok(!error.message.includes(token));
  assert.ok(!JSON.stringify(api).includes(token));
  const echo = new TelegramApi({ token, fetchFn: async () => new Response(JSON.stringify({ ok: false, error_code: 400, description: `bad ${token}` }), { status: 400 }), sleep: async () => {} });
  const echoed = await echo.call("getMe").catch((failure) => failure);
  assert.ok(!echoed.message.includes(token));
});

test("messages to one chat are spaced one second apart, other chats are not held", async () => {
  let clock = 0;
  const slept = [];
  const gate = new RateGate({ perKeyMs: 1000, globalMs: 0, now: () => clock, sleep: async (ms) => { slept.push(ms); clock += ms; } });
  await gate.wait("a");
  await gate.wait("a");
  await gate.wait("b");
  assert.deepEqual(slept, [1000]);
});

test("a malformed token is refused before any request", () => {
  assert.throws(() => new TelegramApi({ token: "not-a-token" }), /Invalid bot token/);
});
