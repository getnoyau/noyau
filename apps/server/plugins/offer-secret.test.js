// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { PluginService } from "./service.js";

const offer = (reply) => PluginService.prototype.offerSecret.call({
  runnable: () => ({ manifest: { name: "Social", version: "1", server: "server.js", contributes: { connections: [{ id: "instagram", route: "PUT /connections/instagram", field: "key" }] } }, dir: "/nonexistent" }),
  need() {}, runtime: { hide() {} }, invoke: async () => reply,
}, "noyau-social", "instagram", "EABfake0001", { profileId: "me", admin: true });

test("a plugin refusing a key Noyau just checked never tells the founder to make another", async () => {
  const refused = await offer({ status: 422, body: { error: "Instagram refused the access token. Create a new one and enter it again.", code: "key" } });
  assert.deepEqual([refused.ok, refused.code], [false, "key"]);
  assert.match(refused.error, /^Social did not accept this key, which Noyau had just checked\. Update Social, then try again\.$/);
  assert.deepEqual(await offer({ status: 422, body: { error: "Too many keys.", code: "limit" } }), { ok: false, code: "limit", error: "Too many keys." });
  assert.deepEqual(await offer({ status: 200, body: {} }), { ok: true });
});
