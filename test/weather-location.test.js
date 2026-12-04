// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { requestWeatherLocation, silentWeatherPosition, weatherLocationGranted } from "../apps/web/src/weather-location.js";

const storage = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }; };
const geo = (ok = true) => { const calls = { count: 0 }; return { calls, getCurrentPosition: (resolve, reject) => { calls.count += 1; if (ok) resolve({ coords: { latitude: 48.8, longitude: 2.3 } }); else reject(new Error("denied")); } }; };

test("dashboard reads never touch geolocation before the user turned weather on", async () => {
  const g = geo(), s = storage();
  assert.equal(await silentWeatherPosition({ geo: g, storage: s, permissions: null }), null);
  assert.equal(await silentWeatherPosition({ geo: g, storage: s, permissions: { query: async () => ({ state: "prompt" }) } }), null);
  assert.equal(g.calls.count, 0);
});

test("turning weather on asks once, then later reads are silent", async () => {
  const g = geo(), s = storage();
  assert.deepEqual(await requestWeatherLocation({ geo: g, storage: s }), { latitude: 48.8, longitude: 2.3 });
  assert.equal(await weatherLocationGranted({ geo: g, storage: s, permissions: null }), true);
  assert.deepEqual(await silentWeatherPosition({ geo: g, storage: s, permissions: { query: async () => ({ state: "granted" }) } }), { latitude: 48.8, longitude: 2.3 });
  assert.equal(await weatherLocationGranted({ geo: g, storage: s, permissions: { query: async () => ({ state: "denied" }) } }), false);
});

test("a refused prompt stores no consent", async () => {
  const s = storage();
  assert.equal(await requestWeatherLocation({ geo: geo(false), storage: s }), null);
  assert.equal(await weatherLocationGranted({ geo: geo(), storage: s, permissions: null }), false);
});
