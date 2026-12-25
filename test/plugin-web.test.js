// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { definePlugin, testPlugin } from "../packages/plugin-sdk/index.js";
import { permissionInfo, validateManifest } from "../packages/shared/plugin-manifest.js";
import { capturePage, capturePatterns } from "../apps/server/plugins/capture.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { connectedAiEngines } from "../apps/server/plugins/ai-engines.js";
import { proxyComplete, proxyWebEngines } from "../apps/server/plugins/ai-proxy.js";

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

test("manifest: the four capabilities are known, with the risk agreed for each", () => {
  assert.deepEqual(["web:read", "media:video", "web:capture", "ai:complete"].map((id) => permissionInfo(id).risk), ["medium", "medium", "high", "critical"]);
  assert.equal(validateManifest(base).ok, true);
});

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

test("web:read: at most five redirects", async () => {
  const pages = { "https://news.test/robots.txt": { status: 404 } };
  for (let index = 0; index < 7; index += 1) pages[`https://news.test/r${index}`] = { status: 302, headers: { location: `/r${index + 1}` } };
  const { svc, call } = await cookService({ pages });
  try {
    await assert.rejects(call("web.read", { url: "https://news.test/r0" }), /Too many redirects \(at most 5\)/);
  } finally { svc.stopAll(); }
});

test("media:video: fixed platform list and plugin hosts, clear error without yt-dlp", async () => {
  const seen = [];
  let missing = false;
  const videoReader = async (url) => {
    seen.push(url);
    if (missing) throw Object.assign(new Error("spawn yt-dlp ENOENT"), { code: "ENOENT" });
    return { title: "Tarte", description: "Pâte, pommes", transcript: "On cuit", thumbnail: "" };
  };
  const { svc, call } = await cookService({ videoReader });
  try {
    const reply = await svc.invoke("cook", "route", null, { method: "POST", path: "/video", body: { url: "https://www.youtube.com/watch?v=abc" } }, { profileId: "sam", admin: false });
    assert.equal(reply.body.title, "Tarte");
    await assert.rejects(call("media.video", { url: "https://shop.test/video.mp4" }), { code: "video-host" });
    await assert.rejects(call("media.video", { url: "https://www.tiktok.com/@a/video/1" }), { code: "network-denied" });
    await assert.rejects(call("media.video", { url: "http://www.youtube.com/watch?v=abc" }), { code: "video-host" });
    missing = true;
    await assert.rejects(call("media.video", { url: "https://www.youtube.com/watch?v=abc" }), { statusCode: 503, code: "video-unavailable", message: /yt-dlp is not installed/ });
    assert.deepEqual(seen, ["https://www.youtube.com/watch?v=abc", "https://www.youtube.com/watch?v=abc"]);
    await svc.store.set("cook", { ...svc.state("cook"), granted: ["network:www.youtube.com"] });
    await assert.rejects(call("media.video", { url: "https://www.youtube.com/watch?v=abc" }), { code: "permission-denied" });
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

test("capture patterns: * stays in a segment, ** crosses them, query ignored by the caller", () => {
  const [one, deep] = capturePatterns(["https://api.shop.test/*/0100", "https://api.shop.test/document/**/products"]);
  assert.equal(one.test("https://api.shop.test/abc/0100"), true);
  assert.equal(one.test("https://api.shop.test/a/b/0100"), false);
  assert.equal(deep.test("https://api.shop.test/document/12/ab/products"), true);
  assert.equal(capturePatterns(undefined).length, 0);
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

test("ai:web: high risk, needs ai:complete, refused unless granted, own budget, audited as a web call", async () => {
  assert.equal(permissionInfo("ai:web").risk, "high");
  assert.ok(validateManifest({ ...base, permissions: ["ai:web"] }).errors.some((error) => error.includes("ai:web permission requires the ai:complete")));
  assert.equal(validateManifest({ ...base, permissions: [...PERMISSIONS, "ai:web"] }).ok, true);
  const asked = [];
  const aiComplete = async (request) => { asked.push(request); return { text: "ok" }; };
  const refused = await cookService({ aiComplete });
  try {
    await assert.rejects(refused.call("ai.complete", { prompt: "x", web: true }), { code: "permission-denied" });
    assert.equal(asked.length, 0);
    await refused.call("ai.complete", { prompt: "x" });
    assert.equal(asked[0].web, undefined);
  } finally { refused.svc.stopAll(); }
  const { svc, audits, call } = await cookService({ aiComplete, granted: [...PERMISSIONS, "ai:web"] });
  try {
    assert.deepEqual(await call("ai.complete", { prompt: "trends", web: true }), { text: "ok" });
    assert.equal(asked.at(-1).web, true);
    assert.equal(audits.at(-1).web, true);
    // Background web calls do not use the five background calls of ai:complete.
    for (let index = 0; index < 12; index += 1) await call("ai.complete", { prompt: "trends", web: true }, null);
    await assert.rejects(call("ai.complete", { prompt: "trends", web: true }, null), { statusCode: 429 });
    for (let index = 0; index < 5; index += 1) await call("ai.complete", { prompt: "plain" }, null);
  } finally { svc.stopAll(); }
});

test("ai proxy: web calls ask llm-proxy for the web tools on Claude only, plain calls ask for no tool", async () => {
  const sent = [];
  const complete = proxyComplete({ url: "http://proxy.test/v1/chat/completions", fetchImpl: async (url, init) => { sent.push({ url, ...init }); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] })); } });
  assert.deepEqual(await complete({ profileId: "sam", prompt: "x", json: true, maxTokens: 10 }), { text: "{}" });
  await complete({ profileId: "sam", system: "s", prompt: "x", maxTokens: 10, web: true });
  assert.equal(sent[0].headers["x-llm-tools"], undefined);
  assert.equal(sent[0].headers["x-llm-only"], undefined);
  assert.equal(JSON.parse(sent[0].body).response_format.type, "json_object");
  assert.equal(sent[1].headers["x-llm-tools"], "web");
  assert.equal(sent[1].headers["x-llm-only"], "claude");
  assert.equal(sent[1].headers["x-noyau-profile"], "sam");
  assert.deepEqual(JSON.parse(sent[1].body).messages.map(({ role }) => role), ["system", "user"]);
  const down = proxyComplete({ url: "http://proxy.test/", fetchImpl: async () => new Response("", { status: 503 }) });
  await assert.rejects(down({ prompt: "x" }), /llm-proxy 503/);
});

test("ai.complete engine: only known values, passed on, the engine that answered comes back and is audited", async () => {
  const asked = [];
  const aiComplete = async (request) => { asked.push(request); return { text: "{}", ...(request.engines ? { engine: "claude" } : {}) }; };
  let offered = [{ id: "codex", label: "Codex" }, { id: "claude", label: "Claude" }];
  const { svc, audits, call } = await cookService({ aiComplete, granted: [...PERMISSIONS, "ai:web"], aiEngines: async () => offered });
  try {
    for (const engine of ["antigravity", "gpt", "", "Codex", "codex,local", "constructor", "__proto__", 1, true, ["codex"], { id: "codex" }]) {
      await assert.rejects(call("ai.complete", { prompt: "x", web: true, engine }), { statusCode: 400, code: "ai-engine" }, JSON.stringify(engine));
    }
    // Without web the proxy would run the ordinary Codex, whose shell reads this machine's files.
    for (const web of [undefined, false, "true", 1]) await assert.rejects(call("ai.complete", { prompt: "x", web, engine: "codex" }), { statusCode: 400, code: "ai-engine" });
    offered = [{ id: "claude", label: "Claude" }];
    await assert.rejects(call("ai.complete", { prompt: "x", web: true, engine: "codex" }), { code: "ai-engine" }, "not offered now");
    offered = [{ id: "codex", label: "Codex" }];
    assert.equal(asked.length, 0);
    await call("ai.complete", { prompt: "x", web: true, engine: "codex" });
    assert.deepEqual(asked.pop().engines, ["codex"], "an engine that is off never replaces the choice");
    offered = [{ id: "codex", label: "Codex" }, { id: "claude", label: "Claude" }];
    assert.deepEqual(await call("ai.complete", { prompt: "x", json: true, web: true, engine: "codex" }), { json: {}, engine: "claude" });
    assert.deepEqual(asked[0].engines, ["codex", "claude"]);
    assert.deepEqual([audits.at(-1).asked, audits.at(-1).engine], ["codex", "claude"]);
    // Without an engine: the same request, reply and audit as before.
    for (const engine of [undefined, null]) assert.deepEqual(await call("ai.complete", { prompt: "x", web: true, engine }), { text: "{}" });
    assert.deepEqual(Object.keys(asked.at(-1)).sort(), ["json", "maxTokens", "profileId", "prompt", "signal", "system", "web"]);
    assert.ok(!("asked" in audits.at(-1)) && !("engine" in audits.at(-1)));

    assert.deepEqual(await call("ai.engines", {}), offered);
    await svc.store.set("cook", { ...svc.state("cook"), aiOff: true });
    assert.deepEqual(await call("ai.engines", {}), []);
    await svc.store.set("cook", { ...svc.state("cook"), aiOff: false, granted: [] });
    await assert.rejects(call("ai.engines", {}), { code: "permission-denied" });
  } finally { svc.stopAll(); }
});

test("ai proxy: a chosen engine goes first with the other behind it, and only a known engine is reported", async () => {
  const sent = [];
  let backend = "claude";
  const complete = proxyComplete({ url: "http://proxy.test/v1/chat/completions", fetchImpl: async (_url, init) => { sent.push(init.headers); return new Response(JSON.stringify({ backend, choices: [{ message: { content: "ok" } }] })); } });
  assert.deepEqual(await complete({ profileId: "sam", prompt: "x", web: true, engines: ["codex", "claude"] }), { text: "ok", engine: "claude" });
  assert.deepEqual([sent[0]["x-llm-tools"], sent[0]["x-llm-backend"], sent[0]["x-llm-only"]], ["web", "codex", "codex,claude"]);
  assert.deepEqual(await complete({ profileId: "sam", prompt: "x", web: true, engines: ["codex"] }), { text: "ok" });
  assert.deepEqual([sent[1]["x-llm-backend"], sent[1]["x-llm-only"]], ["codex", "codex"]);
  backend = "surprise";
  assert.deepEqual(await complete({ profileId: "sam", prompt: "x", web: true, engines: ["codex", "claude"] }), { text: "ok" });
  assert.deepEqual(await complete({ profileId: "sam", prompt: "x", web: true }), { text: "ok" });
  assert.deepEqual(sent[3], { "content-type": "application/json", "x-noyau-profile": "sam", "x-llm-client": "noyau/plugins", "x-llm-tools": "web", "x-llm-only": "claude" });
});

test("ai.engines: signed in, not turned off, and able to search the web safely", async () => {
  const health = (backends) => proxyWebEngines({ url: "http://proxy.test/v1/chat/completions", fetchImpl: async (url) => { assert.equal(String(url), "http://proxy.test/health"); return new Response(JSON.stringify({ backends })); } });
  const full = health([{ id: "claude", web: true }, { id: "antigravity", web: true }, { id: "codex", web: true }, { id: "local", web: false }]);
  const agents = async () => [{ id: "claude", signedIn: true }, { id: "codex", signedIn: true }, { id: "antigravity", signedIn: true }];
  const ids = async (options) => (await connectedAiEngines({ webEngines: full, agents, ...options })()).map(({ id }) => id);
  assert.deepEqual(await connectedAiEngines({ webEngines: full, agents })(), [{ id: "codex", label: "Codex" }, { id: "claude", label: "Claude" }]);
  assert.deepEqual(await ids({ disabled: () => ["codex"] }), ["claude"]);
  assert.deepEqual(await ids({ agents: async () => [{ id: "claude", signedIn: true }, { id: "codex", signedIn: false }] }), ["claude"]);
  assert.deepEqual(await ids({ webEngines: health([{ id: "claude", web: true }, { id: "codex", web: false }]) }), ["claude"], "Codex could not prove its limits");
  assert.deepEqual(await ids({ webEngines: health([{ id: "claude" }, { id: "codex" }]) }), ["claude"], "a proxy from before the choice");
  assert.deepEqual(await ids({ webEngines: async () => { throw new Error("down"); } }), []);
  let reads = 0;
  let now = 0;
  const kept = connectedAiEngines({ webEngines: async () => { reads += 1; return ["codex"]; }, agents, clock: () => now });
  await Promise.all([kept(), kept()]);
  now = 59_000;
  await kept();
  assert.equal(reads, 1);
  now = 60_000;
  await kept();
  assert.equal(reads, 2);
  let off = [];
  const switched = connectedAiEngines({ webEngines: full, agents, disabled: () => off, clock: () => 0 });
  assert.equal((await switched()).length, 2);
  off = ["claude"];
  assert.deepEqual((await switched()).map(({ id }) => id), ["codex"], "turned off at once");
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

test("SDK testPlugin: the engines offered, the one asked and the one that answered", async () => {
  const plugin = definePlugin({ actions: { engines: async (_input, ctx) => ctx.ai.engines(), ask: async ({ engine, web }, ctx) => ctx.ai.complete({ prompt: "x", engine, web }) } });
  const app = testPlugin(plugin, { permissions: ["ai:complete", "ai:web"], ai: () => "ok", aiEngines: [{ id: "codex", label: "Codex" }], aiAnsweredBy: () => "claude" });
  assert.deepEqual(await app.action("engines"), [{ id: "codex", label: "Codex" }]);
  assert.deepEqual(await app.action("ask", { engine: "codex", web: true }), { text: "ok", engine: "claude" });
  assert.deepEqual(await app.action("ask", {}), { text: "ok" });
  for (const input of [{ engine: "gpt", web: true }, { engine: "codex" }, { engine: "claude", web: true }]) await assert.rejects(app.action("ask", input), { code: "ai-engine" });
});

test("SDK testPlugin: fakes for web.read, web.capture, media.video and ai.complete, permissions checked", async () => {
  const plugin = definePlugin({
    tools: {
      read: async ({ url }, ctx) => ctx.web.read(url),
      grab: async ({ url }, ctx) => ctx.web.capture(url, { responses: ["https://shop.test/**"] }),
      watch: async ({ url }, ctx) => ctx.media.video(url),
      ask: async ({ prompt }, ctx) => ctx.ai.complete({ prompt, json: true }),
      search: async ({ prompt }, ctx) => ctx.ai.complete({ prompt, json: true, web: true }),
    },
  });
  const bench = testPlugin(plugin, {
    permissions: ["web:read", "web:capture", "media:video", "ai:complete", "network:shop.test", "network:www.youtube.com"],
    web: async (url) => ({ status: 200, url, text: "page" }),
    capture: async (url, options) => ({ url, responses: options.responses }),
    video: async (url) => ({ title: url }),
    ai: async ({ prompt, profileId }) => ({ prompt, profileId }),
  });
  assert.equal((await bench.tool("read", { url: "https://any.test/a" })).text, "page");
  await assert.rejects(bench.tool("read", { url: "http://any.test/a" }), { code: "network-denied" });
  assert.deepEqual((await bench.tool("grab", { url: "https://shop.test/" })).responses, ["https://shop.test/**"]);
  await assert.rejects(bench.tool("grab", { url: "https://other.test/" }), { code: "network-denied" });
  assert.equal((await bench.tool("watch", { url: "https://www.youtube.com/watch?v=1" })).title, "https://www.youtube.com/watch?v=1");
  assert.deepEqual(await bench.tool("ask", { prompt: "hi" }), { json: { prompt: "hi", profileId: "test" } });
  await assert.rejects(bench.tool("search", { prompt: "hi" }), { code: "permission-denied" });
  const searching = testPlugin(plugin, { permissions: ["ai:complete", "ai:web"], ai: async ({ web }) => ({ web }) });
  assert.deepEqual(await searching.tool("search", { prompt: "hi" }), { json: { web: true } });
  const bare = testPlugin(plugin);
  for (const name of ["read", "grab", "watch", "ask"]) await assert.rejects(bare.tool(name, { url: "https://shop.test/", prompt: "hi" }), { code: "permission-denied" }, name);
});
