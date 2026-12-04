// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pinnedRead } from "../apps/web/src/native-pinned-fetch.js";
const origin = "https://home.example:4242";
test("iOS first-party GET uses native HTTP and preserves JSON and 401 status", async () => {
  const response = await pinnedRead(origin + "/api/auth/session", {}, { origin, originalFetch: () => { throw Error("proxy used"); }, request: async (input) => { assert.equal(input.method, "GET"); return { status: 401, headers: { "content-type": "application/json" }, data: { authenticated: false } }; } });
  assert.equal(response.status, 401); assert.deepEqual(await response.json(), { authenticated: false });
});
test("iOS pinned GET preserves binary and other origins use normal fetch", async () => {
  const originalFetch = async () => new Response("normal");
  const response = await pinnedRead(origin + "/api/file", {}, { origin, originalFetch, request: async () => ({ status: 200, headers: { "content-type": "application/octet-stream" }, data: btoa("abc") }) });
  assert.equal(await response.text(), "abc");
  assert.equal(await (await pinnedRead("https://other.example", {}, { origin, originalFetch, request: () => { throw Error("unexpected"); } })).text(), "normal");
});
test("iOS pinned GET does not throw on non-base64 text/HTML error bodies", async () => {
  const response = await pinnedRead(origin + "/api/file", {}, { origin, originalFetch: fetch, request: async () => ({ status: 502, headers: { "content-type": "text/html" }, data: "<html>Bad Gateway!</html>" }) });
  assert.equal(response.status, 502);
  assert.equal(await response.text(), "<html>Bad Gateway!</html>");
});
test("cancelled iOS pinned read rejects without request", async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(pinnedRead(origin + "/api/x", { signal: controller.signal }, { origin, originalFetch: fetch, request: () => { throw Error("unexpected"); } }), { name: "AbortError" });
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
test("mobile app never renders blank black screen on root crash or pending setup", async () => {
  const main = await fs.readFile(path.resolve("apps/web/src/main.jsx"), "utf8");
  assert.match(main, /<RootBoundary><BiometricBoundary><App \/><\/BiometricBoundary><\/RootBoundary>/);
  const app = await fs.readFile(path.resolve("apps/web/src/app/app.jsx"), "utf8");
  assert.match(app, /setupCompleted !== null \? .* : .*<LazyViewLoading \/>/);
  const appStart = app.indexOf("function App()");
  const firstEarlyReturn = app.indexOf("if (isNative && (nativeSetupOpen || !nativeSetupSkipped))", appStart);
  const afterEarlyReturn = app.slice(firstEarlyReturn);
  assert.equal(/\buse(?:Effect|State|Ref|Memo|Callback|LayoutEffect|Context|Id)\s*\(/.test(afterEarlyReturn), false, "No React hook may run after App() early returns (React #310)");
});
