// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { verifyAccess } from "./playbook-verify.js";

const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const fake = (routes) => {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, init });
    for (const [pattern, response] of routes) if (url.includes(pattern)) return typeof response === "function" ? response(url, init) : response;
    return reply(404, {});
  };
  return { fetchImpl, seen };
};

test("cloudflare: active token passes, the token never appears in the result", async () => {
  const { fetchImpl, seen } = fake([["tokens/verify", reply(200, { result: { status: "active" } })]]);
  const result = await verifyAccess({ verify: "cloudflare", fields: [{ name: "CF" }] }, { CF: "secret-value-123" }, { fetchImpl });
  assert.deepEqual(result, { ok: true, label: "Jeton Cloudflare actif" });
  assert.equal(seen[0].init.headers.authorization, "Bearer secret-value-123");
  assert.doesNotMatch(JSON.stringify(result), /secret-value/);
});

test("zernio: the key is tried on the API, and an error never quotes it", async () => {
  const item = { verify: "zernio", fields: [{ name: "ZERNIO_API_KEY" }] };
  const key = "zernio-key-to-hide";
  const answer = (status, body) => async (url, init) => { assert.equal(new URL(url).host, "api.zernio.com"); assert.equal(init.headers.authorization, `Bearer ${key}`); return { status, ok: status === 200, json: async () => body }; };
  assert.deepEqual(await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(200, { data: [{}, {}] }) }), { ok: true, label: "Zernio · 2 profile(s)" });
  const refused = await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(401, { error: `${key} is revoked` }) });
  assert.equal(refused.refused, true);
  assert.doesNotMatch(refused.error, /to-hide/);
  assert.equal((await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(503, {}) })).refused, false);
});
