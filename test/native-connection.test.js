// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { tr } from "../apps/web/src/i18n.js";
import { probeNoyau, validateNativeServer } from "../apps/web/src/native-connection.js";

test("native server accepts HTTPS origins only, without credentials, paths or fragments", () => {
  assert.equal(validateNativeServer(" https://home.example:4242/ "), "https://home.example:4242");
  for (const value of ["http://home.example", "https://user:pass@home.example", "https://home.example/path", "https://home.example/?a=b", "https://home.example/#x", "not-a-url"]) assert.throws(() => validateNativeServer(value));
});
test("reachability distinguishes unauthenticated, authenticated, malformed and TLS/network failures", async () => {
  let options;
  assert.deepEqual(await probeNoyau("https://home.example", { fetcher: async (url, init) => { assert.equal(url, "https://home.example/api/auth/session"); options = init; return Response.json({ error: "Unauthorized" }, { status: 401 }); } }), { reachable: true, authenticated: false });
  assert.equal(options.credentials, "include");
  assert.equal((await probeNoyau("https://home.example", { fetcher: async () => Response.json({ authenticated: true, profile: { id: "owner" } }) })).profile.id, "owner");
  await assert.rejects(probeNoyau("https://home.example", { fetcher: async () => Response.json({}) }), { message: tr("native.serverNotNoyau") });
  await assert.rejects(probeNoyau("https://home.example", { fetcher: async () => { throw new TypeError("TLS rejected"); } }), /TLS rejected/);
});
