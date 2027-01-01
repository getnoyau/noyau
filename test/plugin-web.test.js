// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { capturePage, capturePatterns } from "../apps/server/plugins/capture.js";
import { PluginService } from "../apps/server/plugins/service.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const PERMISSIONS = ["web:read", "web:capture", "media:video", "ai:complete", "network:shop.test", "network:intranet.test", "network:www.youtube.com"];
const base = { manifestVersion: 1, id: "cook", name: "Cuisine", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js", permissions: PERMISSIONS };
const ADDRESSES = { "shop.test": "93.184.216.34", "news.test": "93.184.216.35", "intranet.test": "10.0.0.7", "evil.test": "192.168.1.1", "www.youtube.com": "142.250.1.1" };

// Fake network: pages[url] = { status, headers, body } or a function of the request.
async function cookService({ pages = {}, videoReader, capture, aiComplete, aiEngines, granted = PERMISSIONS } = {}) {
  const src = await tempDir("noyau-plugin-cook-src-");
  await fs.writeFile(path.join(src, "noyau-plugin.json"), JSON.stringify(base));
  await fs.writeFile(path.join(src, "server.js"), `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({
  routes: {
    "POST /read": async (request, ctx) => ctx.web.read(request.body.url),
    "POST /video": async (request, ctx) => ctx.media.video(request.body.url),
    "POST /capture": async (request, ctx) => ctx.web.capture(request.body.url, { responses: request.body.responses }),
    "POST /ai": async (request, ctx) => ctx.ai.complete({ system: "Réponds en JSON.", prompt: request.body.prompt, json: true }),
  },
});
`);
  const sent = [];
  const audits = [];
  const pinnedFetch = async (target, init) => {
    sent.push({ url: String(target), address: init.address, headers: init.headers });
    const page = typeof pages[String(target)] === "function" ? pages[String(target)](init) : pages[String(target)];
    if (!page) return new Response("absent", { status: 404 });
    return new Response(page.body ?? "", { status: page.status || 200, headers: page.headers || { "content-type": "text/html" } });
  };
  const dataDir = await tempDir("noyau-plugin-cook-");
  const svc = new PluginService({
    pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"], primaryProfileId: () => "alex",
    lookup: async (host) => (ADDRESSES[host] ? [{ address: ADDRESSES[host] }] : Promise.reject(new Error("ENOTFOUND"))),
    pinnedFetch, audit: async (entry) => { audits.push(entry); },
    ...(videoReader ? { videoReader } : {}), ...(capture ? { capture } : {}), ...(aiComplete ? { aiComplete } : {}), ...(aiEngines ? { aiEngines } : {}),
  });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: preview.permissions?.map?.((item) => item.id || item) || [] });
  await svc.store.set("cook", { ...svc.state("cook"), granted, availability: "members" });
  const call = (method, params, profileId = "sam") => svc.hostCall(method, params, { pluginId: "cook", profileId });
  return { svc, sent, audits, call };
}

test("web:read: any public host, Noyau's headers only, robots.txt and private addresses checked at every hop", async () => {
  const { svc, sent, call } = await cookService({ pages: {
    "https://news.test/robots.txt": { body: "User-agent: *\nDisallow: /private\n", headers: { "content-type": "text/plain" } },
    "https://news.test/recette": { body: "<h1>Tarte</h1>" },
    "https://news.test/private/a": { body: "secret" },
    "https://news.test/to-intranet": { status: 302, headers: { location: "https://intranet.test/" } },
    "https://news.test/to-shop": { status: 301, headers: { location: "https://shop.test/p" } },
    "https://shop.test/robots.txt": { status: 503, body: "" },
    "https://news.test/image": { body: "x", headers: { "content-type": "image/png" } },
  } });
  try {
    const page = await svc.invoke("cook", "route", null, { method: "POST", path: "/read", body: { url: "https://news.test/recette" } }, { profileId: "sam", admin: false });
    assert.deepEqual(page.body, { status: 200, url: "https://news.test/recette", contentType: "text/html", text: "<h1>Tarte</h1>" });
    const request = sent.find((item) => item.url === "https://news.test/recette");
    assert.deepEqual(Object.keys(request.headers).sort(), ["accept", "user-agent"]);
    assert.match(request.headers["user-agent"], /^NoyauPluginReader\//);
    await assert.rejects(call("web.read", { url: "https://news.test/private/a" }), { code: "robots-denied" });
    assert.ok(!sent.some((item) => item.url === "https://news.test/private/a"));
    // A named network host gives no exception here: web:read never reaches a private address.
    await assert.rejects(call("web.read", { url: "https://intranet.test/" }), { code: "network-denied" });
    await assert.rejects(call("web.read", { url: "https://news.test/to-intranet" }), { code: "network-denied" });
    await assert.rejects(call("web.read", { url: "https://news.test/to-shop" }), { code: "robots-denied" });
    await assert.rejects(call("web.read", { url: "http://news.test/recette" }), { code: "network-denied" });
    await assert.rejects(call("web.read", { url: "https://news.test/image" }), { statusCode: 415 });
    await svc.store.set("cook", { ...svc.state("cook"), granted: ["network:news.test"] });
    await assert.rejects(call("web.read", { url: "https://news.test/recette" }), { code: "permission-denied" });
  } finally { svc.stopAll(); }
});

test("web:capture: plugin hosts only, never a private address, one capture at a time, patterns checked", async () => {
  let release;
  const checks = [];
  const capture = async ({ url, patterns, check }) => {
    for (const target of ["https://shop.test/app.js", "https://evil.test/x", "https://intranet.test/", "https://tracker.test/t.js"]) {
      try { checks.push([target, await check(new URL(target))]); } catch (error) { checks.push([target, error.code]); }
    }
    await new Promise((resolve) => { release = resolve; });
    return { url, status: 200, responses: [], patterns: patterns.length, blocked: 0, truncated: false };
  };
  const { svc, call } = await cookService({ capture });
  try {
    const first = call("web.capture", { url: "https://shop.test/catalogue", responses: ["https://shop.test/api/**/products"] });
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(call("web.capture", { url: "https://shop.test/catalogue" }), { statusCode: 429, code: "capture-busy" });
    release();
    assert.equal((await first).patterns, 1);
    assert.deepEqual(checks, [["https://shop.test/app.js", "93.184.216.34"], ["https://evil.test/x", "network-denied"], ["https://intranet.test/", "network-denied"], ["https://tracker.test/t.js", "network-denied"]]);
    await assert.rejects(call("web.capture", { url: "https://shop.test/", responses: ["shop.test/*"] }), /Invalid pattern/);
    await assert.rejects(call("web.capture", { url: "https://shop.test/", responses: Array(11).fill("https://shop.test/a") }), /10 motifs/);
  } finally { svc.stopAll(); }
});

test("ai:complete: charged to the caller, background on the primary admin with a lower budget, audit without text", async () => {
  const asked = [];
  let answer = '{"title":"Tarte"}';
  const aiComplete = async (request) => { asked.push(request); return { text: answer }; };
  const { svc, audits, call } = await cookService({ aiComplete });
  try {
    const reply = await svc.invoke("cook", "route", null, { method: "POST", path: "/ai", body: { prompt: "Tarte aux pommes" } }, { profileId: "sam", admin: false });
    assert.deepEqual(reply.body, { json: { title: "Tarte" } });
    assert.equal(asked[0].profileId, "sam");
    assert.equal(asked[0].system, "Réponds en JSON.");
    assert.equal(asked[0].json, true);
    assert.ok(asked[0].maxTokens <= 4000);
    assert.equal(audits[0].action, "plugin.ai.complete");
    assert.equal(audits[0].profileId, "sam");
    assert.equal(audits[0].inputChars, "Réponds en JSON.".length + "Tarte aux pommes".length);
    assert.equal(audits[0].outputChars, answer.length);
    assert.ok(!JSON.stringify(audits).includes("Tarte"));
    answer = "pas du JSON";
    await assert.rejects(call("ai.complete", { prompt: "x", json: true }), { code: "ai-invalid" });
    assert.deepEqual(await call("ai.complete", { prompt: "x" }), { text: "pas du JSON" });
    await assert.rejects(call("ai.complete", { prompt: "x".repeat(60_001) }), { statusCode: 413 });
    await assert.rejects(call("ai.complete", { prompt: " " }), /prompt vide/);
    for (let index = 0; index < 5; index += 1) await call("ai.complete", { prompt: "tâche" }, null);
    assert.equal(asked.at(-1).profileId, "alex");
    assert.equal(audits.at(-1).background, true);
    await assert.rejects(call("ai.complete", { prompt: "tâche" }, null), { statusCode: 429 });
    await call("ai.complete", { prompt: "encore" }, "sam");
    // Switch in the plugin page: off without uninstalling, on again.
    assert.deepEqual(svc.describe("cook").ai, { enabled: true });
    await svc.update("cook", { ai: false });
    assert.deepEqual(svc.describe("cook").ai, { enabled: false });
    await assert.rejects(call("ai.complete", { prompt: "x" }), { code: "ai-disabled" });
    await svc.update("cook", { ai: true });
    assert.deepEqual(await call("ai.complete", { prompt: "x" }), { text: "pas du JSON" });
    await svc.store.set("cook", { ...svc.state("cook"), granted: [] });
    await assert.rejects(call("ai.complete", { prompt: "x" }), { code: "permission-denied" });
  } finally { svc.stopAll(); }
});

test("ai:complete: unavailable without a model, per-account budget of 30 calls", async () => {
  const { svc, call } = await cookService();
  try {
    await assert.rejects(call("ai.complete", { prompt: "x" }), { statusCode: 503, code: "ai-unavailable" });
  } finally { svc.stopAll(); }
  const busy = await cookService({ aiComplete: async () => ({ text: "ok" }) });
  try {
    for (let index = 0; index < 30; index += 1) await busy.call("ai.complete", { prompt: "x" });
    await assert.rejects(busy.call("ai.complete", { prompt: "x" }), { statusCode: 429 });
    assert.deepEqual(await busy.call("ai.complete", { prompt: "x" }, "lou"), { text: "ok" });
  } finally { busy.svc.stopAll(); }
});

// Real headless Chromium, fake network: every request is answered by fetchPinned after check, nothing leaves the machine.
test("capturePage: isolated Chromium keeps matching responses and blocks other hosts, redirects included", async (t) => {
  let chromium;
  try { ({ chromium } = await import("playwright")); await fs.access(chromium.executablePath()); } catch { t.skip("Chromium absent"); return; }
  const pages = {
    "https://shop.test/catalogue": { body: `<html><body><script>
      fetch("/api/12/products").then((r) => r.json()).then((d) => { document.body.dataset.count = d.items.length; });
      fetch("https://evil.test/steal").catch(() => {});
      fetch("/hop").catch(() => {});
    </script><img src="https://shop.test/pic.png"></body></html>` },
    "https://shop.test/api/12/products": { body: '{"items":[1,2]}', headers: { "content-type": "application/json", "set-cookie": "a=b" } },
    "https://shop.test/hop": { status: 302, headers: { location: "https://intranet.test/admin" } },
  };
  const fetched = [];
  const result = await capturePage({
    url: "https://shop.test/catalogue",
    patterns: capturePatterns(["https://shop.test/api/*/products"]),
    html: true,
    check: async (target) => { if (target.hostname !== "shop.test") throw Object.assign(new Error("denied"), { code: "network-denied" }); return "93.184.216.34"; },
    fetchPinned: async (target, init) => {
      fetched.push(String(target));
      assert.ok(!Object.keys(init.headers).some((name) => /^cookie$/i.test(name)));
      const page = pages[String(target)];
      return page ? new Response(page.body ?? "", { status: page.status || 200, headers: page.headers || { "content-type": "text/html" } }) : new Response("", { status: 404 });
    },
    timeoutMs: 20_000,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.responses.map(({ url, body }) => [url, body]), [["https://shop.test/api/12/products", '{"items":[1,2]}']]);
  assert.match(result.html, /data-count="2"/);
  assert.ok(result.blocked >= 2, `blocked ${result.blocked}`);
  assert.ok(!fetched.some((url) => url.includes("evil.test") || url.includes("intranet.test") || url.includes("pic.png")));
});
