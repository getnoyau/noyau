// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../apps/site/functions/_middleware.js";

const call = (path, ip = "203.0.113.9", allowed = "198.51.100.1") => onRequest({
  request: new Request(`https://getnoyau.com${path}`, { headers: { "CF-Connecting-IP": ip } }),
  env: { ALLOWED_IPS: allowed },
  next: async () => new Response("ok"),
});

test("restricted site keeps home, pricing, legal pages and their assets public", async () => {
  for (const path of ["/", "/index.html", "/fr/", "/de", "/pricing/", "/fr/tarifs/", "/es/precios/index.html", "/ja/", "/pt/precos/", "/zh/pricing/", "/legal/", "/terms/", "/privacy", "/support/index.html", "/assets/site.75d382355b.css"]) {
    assert.equal((await call(path)).status, 200, path);
  }
});

test("restricted site blocks other pages for unknown IPs", async () => {
  for (const path of ["/features/", "/docs/", "/fr/docs/", "/demo/", "/terms-old/", "/pricing/x/", "/assets/a/b.js", "/sitemap.xml"]) {
    assert.equal((await call(path)).status, 403, path);
  }
  assert.equal((await call("/docs/", "198.51.100.1")).status, 200);
  assert.equal((await call("/docs/", "203.0.113.9", "")).status, 200);
});

test("www redirects permanently to the apex domain, keeping path and query", async () => {
  const res = await onRequest({ request: new Request("https://www.getnoyau.com/fr/docs/?q=1"), env: {}, next: async () => new Response("ok") });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://getnoyau.com/fr/docs/?q=1");
});
