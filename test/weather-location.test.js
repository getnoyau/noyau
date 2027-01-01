// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { silentWeatherPosition } from "../apps/web/src/weather-location.js";

const storage = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }; };
const geo = (ok = true) => { const calls = { count: 0 }; return { calls, getCurrentPosition: (resolve, reject) => { calls.count += 1; if (ok) resolve({ coords: { latitude: 48.8, longitude: 2.3 } }); else reject(new Error("denied")); } }; };

test("dashboard reads never touch geolocation before the user turned weather on", async () => {
  const g = geo(), s = storage();
  assert.equal(await silentWeatherPosition({ geo: g, storage: s, permissions: null }), null);
  assert.equal(await silentWeatherPosition({ geo: g, storage: s, permissions: { query: async () => ({ state: "prompt" }) } }), null);
  assert.equal(g.calls.count, 0);
});
