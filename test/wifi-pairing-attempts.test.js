// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { pairingAttempts } from "../apps/web/src/wifi-pairing-attempts.js";

const KEY = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";
const OTHER = "A".repeat(43) + "=";
const FIRST = "https://192.168.50.10:4243";
const server = { origin: FIRST, others: ["https://192.168.50.11:4243", "https://192.168.50.12:4243"] };

// `keys`: what each address presents (absent: mute). `start`: what its start request does.
function phone(keys, start) {
  const posts = [];
  return {
    posts,
    measure: (origin) => (keys[origin] ? Promise.resolve(keys[origin]) : Promise.reject(new Error("mute"))),
    transport: (origin) => async (path) => { posts.push(`${origin}${path}`); return start(origin, path); },
  };
}
const cut = async () => { throw new Error("Serveur injoignable."); };
const refusal = async () => ({ status: 429, body: { code: "rate-limited", error: "Too many attempts." }, spki: KEY });
const begin = async (pairing, target = server) => {
  const attempts = pairingAttempts({ pairing, server: target, timeoutMs: 50 });
  try { await attempts.begin("Pixel"); return null; } catch (failure) { return attempts.diagnose(failure); }
};

test("a start answered then cut is retried once on the other port, and never revealed", async () => {
  const pairing = phone({ [FIRST]: KEY, "https://192.168.50.10:4242": KEY }, cut);
  const failure = await begin(pairing);
  assert.deepEqual(pairing.posts, [`${FIRST}/api/pairing/start`, "https://192.168.50.10:4242/api/pairing/start"]);
  assert.equal(failure.answered, true, "the computer is there: not a Wi-Fi problem");
});

test("an answer slower than the native limit on a lone address is retried on it, then told as such", async () => {
  const pairing = phone({ [FIRST]: KEY }, cut);
  const failure = await begin(pairing, { origin: FIRST });
  assert.deepEqual(pairing.posts, [`${FIRST}/api/pairing/start`, `${FIRST}/api/pairing/start`]);
  assert.equal(failure.answered, true);
});

test("one mute address of three is passed over for one with the same key", async () => {
  const pairing = phone({ "https://192.168.50.12:4243": KEY }, cut);
  await begin(pairing);
  assert.deepEqual(pairing.posts.map((post) => new URL(post).host), ["192.168.50.10:4243", "192.168.50.12:4243"]);
});

test("another key is never tried, and a computer nothing reaches keeps the Wi-Fi advice", async () => {
  const pairing = phone({ [FIRST]: KEY, "https://192.168.50.10:4242": OTHER, "https://192.168.50.11:4243": OTHER }, cut);
  await begin(pairing);
  assert.deepEqual(pairing.posts.map((post) => new URL(post).host), ["192.168.50.10:4243", "192.168.50.10:4243"]);
  const silent = phone({}, cut);
  assert.equal((await begin(silent)).answered, false);
  assert.equal(silent.posts.length, 1);
});

test("an answer from the server is not retried", async () => {
  const pairing = phone({ [FIRST]: KEY }, refusal);
  const failure = await begin(pairing);
  assert.equal(pairing.posts.length, 1);
  assert.deepEqual([failure.code, failure.status], ["rate-limited", 429]);
});
