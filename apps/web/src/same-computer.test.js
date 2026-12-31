// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { adoptSameComputer, otherPortOfSameComputer, otherPortOrigin } from "./same-computer.js";
import { rememberServer, serverSession, switchServerSession } from "./known-servers.js";
import { forgetNativeCredentials } from "./session-token.js";

const A = "https://192.168.1.8:4243";
const B = "https://192.168.1.8:4242";
const KEY = `${"a".repeat(43)}=`;
const OTHER_KEY = `${"b".repeat(43)}=`;

const memory = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
};
// Paired on A, signed in there, then switched to `next`.
const paired = (next) => {
  const storage = memory();
  rememberServer(A, { name: "Desk", pin: KEY }, storage);
  storage.setItem("noyau:token", "secret");
  storage.setItem("noyau:profile", "alice");
  switchServerSession(A, next, storage);
  return storage;
};
const phone = (keys) => {
  const pins = [];
  return { pins, pairing: { measure: async (origin) => keys[origin] ?? Promise.reject(new Error("silent")), pin: async (origin, spki) => pins.push([origin, spki]) } };
};

test("the other port with the same key keeps the session", async () => {
  const storage = paired(B);
  const { pairing, pins } = phone({ [B]: KEY });
  assert.equal(serverSession(B, B, storage), null);
  assert.equal(await adoptSameComputer(B, { pairing, current: B, storage }), true);
  assert.deepEqual(serverSession(B, B, storage), { token: "secret", profile: "alice" });
  assert.deepEqual(pins, [[B, KEY]]);
});

for (const [name, origin, keys] of [
  ["another key", B, { [B]: OTHER_KEY }],
  ["a key that could not be measured", B, {}],
  ["another host with the same key", "https://192.168.1.9:4242", { "https://192.168.1.9:4242": KEY }],
  ["a public address", "https://noyau.example:4242", { "https://noyau.example:4242": KEY }],
]) {
  test(`${name} never receives the token`, async () => {
    const storage = paired(origin);
    const { pairing, pins } = phone(keys);
    assert.equal(await adoptSameComputer(origin, { pairing, current: origin, storage }), false);
    assert.equal(serverSession(origin, origin, storage), null);
    assert.deepEqual(pins, []);
  });
}

test("a port already pinned to another key stays refused", async () => {
  const storage = paired(B);
  rememberServer(B, { pin: OTHER_KEY }, storage);
  const { pairing } = phone({ [B]: KEY });
  assert.equal(await adoptSameComputer(B, { pairing, current: B, storage }), false);
  assert.equal(serverSession(B, B, storage), null);
});

test("a session the port refused is replaced by the one of the same computer", async () => {
  const storage = paired(B);
  storage.setItem("noyau:token", "stale");
  const { pairing } = phone({ [B]: KEY });
  assert.equal(await adoptSameComputer(B, { pairing, current: B, storage }), false);
  assert.equal(await adoptSameComputer(B, { pairing, current: B, isRefused: true, storage }), true);
  assert.equal(serverSession(B, B, storage).token, "secret");
});

test("the fallback is the other standard port, only with a key pinned for that host", async () => {
  assert.equal(otherPortOrigin(A), B);
  assert.equal(otherPortOrigin("https://192.168.1.8:9000"), null);
  const storage = paired(B);
  assert.equal(await otherPortOfSameComputer(A, { pairing: phone({ [B]: KEY }).pairing, storage }), B);
  assert.equal(await otherPortOfSameComputer(A, { pairing: phone({ [B]: OTHER_KEY }).pairing, storage }), null);
  assert.equal(await otherPortOfSameComputer(A, { pairing: phone({}).pairing, storage }), null);
  assert.equal(await otherPortOfSameComputer(A, { pairing: phone({ [B]: KEY }).pairing, storage: memory() }), null);
});

test("a measure that never answers ends", async () => {
  const storage = paired(B);
  const pairing = { measure: () => new Promise(() => {}), pin: async () => {} };
  assert.equal(await adoptSameComputer(B, { pairing, current: B, storage, timeoutMs: 20 }), false);
});

// Signed out while the network was cut: the server never revoked the token, so no copy of it may remain.
for (const [from, then] of [[B, A], [A, B]]) {
  test(`signing out on ${new URL(from).port} leaves no session for ${new URL(then).port}`, async () => {
    const storage = paired(B);
    const { pairing } = phone({ [A]: KEY, [B]: KEY });
    await adoptSameComputer(B, { pairing, current: B, storage });
    switchServerSession(B, A, storage);
    switchServerSession(A, from, storage);
    forgetNativeCredentials(from, storage);
    switchServerSession(from, then, storage);
    await adoptSameComputer(then, { pairing, current: then, storage });
    assert.equal(serverSession(then, then, storage), null);
  });
}
