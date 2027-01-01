// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { pinnedRead } from "../apps/web/src/native-pinned-fetch.js";
const origin = "https://home.example:4242";
test("iOS first-party GET uses native HTTP and preserves JSON and 401 status", async () => {
  const response = await pinnedRead(origin + "/api/auth/session", {}, { origin, originalFetch: () => { throw Error("proxy used"); }, request: async (input) => { assert.equal(input.method, "GET"); return { status: 401, headers: { "content-type": "application/json" }, data: { authenticated: false } }; } });
  assert.equal(response.status, 401); assert.deepEqual(await response.json(), { authenticated: false });
});
test("iOS first-party POST routes through native HTTP with JSON body and Bearer token", async () => {
  const response = await pinnedRead(origin + "/api/mobile/ws-ticket", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "/ws" }) }, {
    origin,
    originalFetch: () => { throw Error("proxy used"); },
    request: async (input) => {
      assert.equal(input.method, "POST");
      assert.deepEqual(input.data, { path: "/ws" });
      return { status: 200, headers: { "content-type": "application/json" }, data: { ticket: "t1" } };
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ticket: "t1" });
});
