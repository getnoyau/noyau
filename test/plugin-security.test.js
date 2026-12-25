// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { authenticatePluginRequest, createPluginApiTokens, pluginLoopbackHeaders, pluginRouteAllowed } from "../apps/server/plugins/api-token.js";
import { assertPinnedHead, checkoutPinnedCommit } from "../apps/server/plugins/package.js";
import { fetchRegistryIndex, OFFICIAL_SOURCE, REGISTRY_PUBLIC_KEY, registryRelease, stageRegistryPlugin, verifyRegistryIndex } from "../apps/server/plugins/registry.js";
import { NOYAU_CALLS, PluginService } from "../apps/server/plugins/service.js";
import { pinnedHttpsRequest } from "../apps/server/public-url-fetch.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

// --- 1. ctx.noyau loopback token ---

const MASTER = "master-token-value";
const SENSITIVE = [
  ["GET", "/api/admin/profiles"], ["POST", "/api/auth/api-tokens"], ["GET", "/api/auth/api-tokens"], ["POST", "/api/plugins/install"],
  ["POST", "/api/automations"], ["GET", "/api/vault"], ["POST", "/api/ssh/authorized-keys"], ["PUT", "/api/server-config"],
  ["POST", "/api/exposure"], ["GET", "/api/notes/../admin"], ["GET", "/api/notes%2f..%2fadmin"], ["DELETE", "/api/notes"],
  ["GET", "/api/projects/project-abc-0a1b2c/files"], ["GET", "/api/projects/../links"], ["GET", "/api/projects/../brand"], ["DELETE", "/api/projects/project-abc-0a1b2c"],
];

test("plugin token: every ctx.noyau route is allowed, sensitive routes never are", () => {
  for (const call of Object.values(NOYAU_CALLS)) {
    const [method, apiPath] = call.request({ projectId: "project-abc-0a1b2c", hosts: ["x.com"], file: "logo.png", source: "logo.png", name: "logo.png", network: "youtube", cardId: "cc_0123456789ab" }, { pluginId: "hello" });
    assert.ok(pluginRouteAllowed(method, apiPath), `${method} ${apiPath}`);
  }
  const tokens = createPluginApiTokens();
  for (const [method, apiPath] of SENSITIVE) {
    assert.equal(pluginRouteAllowed(method, apiPath), false, `${method} ${apiPath}`);
    assert.throws(() => tokens.issue({ pluginId: "hello", profileId: "lea", method, path: apiPath }), /Route not allowed/);
  }
});

test("plugin token: bound to its route, signed, short-lived", () => {
  let now = 1_000;
  const tokens = createPluginApiTokens({ clock: () => now, ttlMs: 60_000 });
  const token = tokens.issue({ pluginId: "hello", profileId: "lea", method: "GET", path: "/api/notes?limit=5" });
  assert.deepEqual(tokens.verify(token, { method: "GET", url: "/api/notes?limit=50" }), { pluginId: "hello", profileId: "lea" });
  assert.equal(tokens.verify(token, { method: "POST", url: "/api/notes" }), null);
  assert.equal(tokens.verify(token, { method: "GET", url: "/api/admin/profiles" }), null);
  assert.equal(tokens.verify(token, { method: "GET", url: "/api/todos" }), null);
  const [body, mac] = token.slice(4).split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), u: "alex" })).toString("base64url");
  assert.equal(tokens.verify(`npt_${forged}.${mac}`, { method: "GET", url: "/api/notes" }), null);
  assert.equal(createPluginApiTokens().verify(token, { method: "GET", url: "/api/notes" }), null);
  now += 60_001;
  assert.equal(tokens.verify(token, { method: "GET", url: "/api/notes" }), null);
});

test("plugin token: X-Noyau-Profile and ?profile= cannot change the account", () => {
  const tokens = createPluginApiTokens();
  const headers = pluginLoopbackHeaders(tokens, { pluginId: "hello", profileId: "lea", pluginName: "Hello", method: "GET", path: "/api/todos" });
  const request = { method: "GET", originalUrl: "/api/todos?profile=alex", headers: { ...headers, "x-noyau-profile": "alex" } };
  assert.deepEqual(authenticatePluginRequest(request, tokens), { pluginId: "hello", profileId: "lea" });
  assert.deepEqual(authenticatePluginRequest(request, tokens, { allowed: () => false }), { denied: true });
  assert.equal(authenticatePluginRequest({ method: "GET", url: "/api/todos", headers: { authorization: `Bearer ${MASTER}` } }, tokens), null);
});

test("ctx.noyau: no master token, no delegated profile header, account from the server-bound call", async (t) => {
  const dataDir = await tempDir(t, "noyau-plugin-sec-");
  const tokens = createPluginApiTokens();
  const seen = [];
  const service = new PluginService({
    pluginsDir: repoPlugins, dataDir, version: "0.229.1",
    noyauApi: (caller) => async (method, apiPath) => {
      const headers = pluginLoopbackHeaders(tokens, { ...caller, method, path: apiPath });
      seen.push({ caller, headers, auth: authenticatePluginRequest({ method, url: apiPath, headers: { ...headers, "x-noyau-profile": "alex" } }, tokens) });
      return { notes: [] };
    },
  });
  await service.load();
  await service.confirm((await service.stage({ kind: "folder", path: example })).token, { accepted: [] });
  await service.store.set("hello", { ...service.state("hello"), granted: ["notes:read"] });
  await service.hostCall("noyau", { name: "notes.list", args: { profile: "alex" } }, { pluginId: "hello", profileId: "lea" });
  const [{ caller, headers, auth }] = seen;
  assert.deepEqual(caller, { pluginId: "hello", profileId: "lea", name: service.entry("hello").manifest.name });
  assert.ok(!JSON.stringify(headers).includes(MASTER));
  assert.match(headers.authorization, /^Bearer npt_/);
  assert.equal(Object.keys(headers).some((name) => name.toLowerCase() === "x-noyau-profile"), false);
  assert.deepEqual(auth, { pluginId: "hello", profileId: "lea" });
});

// --- 2. ctx.fetch: pinned address and checked redirects ---

async function fetchService(t, { granted, lookup, responses }) {
  const dataDir = await tempDir(t, "noyau-plugin-fetch-");
  const sent = [];
  const service = new PluginService({
    pluginsDir: repoPlugins, dataDir, version: "0.229.1", lookup,
    pinnedFetch: async (url, options) => { sent.push({ url: String(url), address: options.address, headers: options.headers }); return responses.shift() || new Response("ok", { status: 200 }); },
  });
  await service.load();
  await service.confirm((await service.stage({ kind: "folder", path: example })).token, { accepted: [] });
  await service.store.set("hello", { ...service.state("hello"), granted });
  return { service, sent, context: { pluginId: "hello", profileId: "lea" } };
}

test("ctx.fetch: a resolver that changes its answer cannot rebind the request", async (t) => {
  const answers = ["93.184.216.34", "127.0.0.1"];
  let lookups = 0;
  const { service, sent, context } = await fetchService(t, { granted: ["network:*.orbit.test"], lookup: async () => [{ address: answers[Math.min(lookups++, 1)] }], responses: [] });
  assert.equal((await service.hostCall("fetch", { url: "https://api.orbit.test/x" }, context)).status, 200);
  assert.equal(lookups, 1);
  assert.deepEqual(sent.map(({ address }) => address), ["93.184.216.34"]);
  await assert.rejects(service.hostCall("fetch", { url: "https://api.orbit.test/x" }, context), /private address/);
  assert.equal(sent.length, 1);
});

test("ctx.fetch: redirects to 127.0.0.1 or 169.254.169.254 are refused, even with network:*", async (t) => {
  for (const location of ["https://127.0.0.1/admin", "https://169.254.169.254/latest/meta-data/", "http://api.orbit.test/plain", "https://rebind.orbit.test/"]) {
    const { service, sent, context } = await fetchService(t, {
      granted: ["network:*"],
      lookup: async (host) => [{ address: host === "rebind.orbit.test" ? "10.0.0.7" : "93.184.216.34" }],
      responses: [new Response(null, { status: 302, headers: { location } })],
    });
    await assert.rejects(service.hostCall("fetch", { url: "https://api.orbit.test/start" }, context), { code: "network-denied" }, location);
    assert.equal(sent.length, 1, location);
  }
});

test("ctx.fetch: redirects are re-checked per hop, capped at 5, credentials dropped across origins", async (t) => {
  const hop = (location) => new Response(null, { status: 302, headers: { location } });
  const ok = await fetchService(t, {
    granted: ["network:*.orbit.test"], lookup: async () => [{ address: "93.184.216.34" }],
    responses: [hop("/next"), hop("https://cdn.orbit.test/file"), new Response("done", { status: 200 })],
  });
  const reply = await ok.service.hostCall("fetch", { url: "https://api.orbit.test/a", headers: { authorization: "Bearer k" } }, ok.context);
  assert.equal(reply.body, "done");
  assert.deepEqual(ok.sent.map(({ url }) => url), ["https://api.orbit.test/a", "https://api.orbit.test/next", "https://cdn.orbit.test/file"]);
  assert.equal(ok.sent[1].headers.authorization, "Bearer k");
  assert.equal(ok.sent[2].headers.authorization, undefined);
  const loop = await fetchService(t, { granted: ["network:*.orbit.test"], lookup: async () => [{ address: "93.184.216.34" }], responses: Array.from({ length: 10 }, () => hop("/again")) });
  await assert.rejects(loop.service.hostCall("fetch", { url: "https://api.orbit.test/a" }, loop.context), /Too many redirects/);
  assert.equal(loop.sent.length, 6);
});

test("ctx.fetch: the reply gives limits, waits, missing rights and upload addresses, never cookies", async (t) => {
  const useful = { "content-type": "text/plain", "ratelimit-policy": "600;w=86400", "x-ratelimit-remaining": "4", "vendor-ratelimit-credits": "0", "retry-after": "30", "www-authenticate": "Bearer error=\"insufficient_scope\"", location: "/uploads/1" };
  const { service, context } = await fetchService(t, {
    granted: ["network:api.orbit.test"], lookup: async () => [{ address: "93.184.216.34" }],
    responses: [new Response("", { status: 201, headers: { ...useful, "set-cookie": "session=1", "x-internal": "no" } })],
  });
  assert.deepEqual((await service.hostCall("fetch", { url: "https://api.orbit.test/uploads", method: "POST" }, context)).headers, useful);
});

test("pinnedHttpsRequest: the socket goes to the pinned address, never to DNS", async (t) => {
  const dir = await tempDir(t, "noyau-pinned-");
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=rebind.invalid", "-addext", "subjectAltName=DNS:rebind.invalid"], { stdio: "ignore" });
  const ca = await fs.readFile(cert);
  const server = https.createServer({ key: await fs.readFile(key), cert: ca }, (request, response) => response.end(`pinned ${request.headers.host}`));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  // .invalid never resolves: a reply proves the connection used the pinned address.
  const response = await pinnedHttpsRequest(`https://rebind.invalid:${server.address().port}/`, { address: "127.0.0.1", ca });
  assert.equal(await response.text(), `pinned rebind.invalid:${server.address().port}`);
  await assert.rejects(pinnedHttpsRequest("https://rebind.invalid/", { address: "not-an-ip" }), /Invalid pinned address/);
});

// --- 3. Registry: Ed25519 signature and commit pin ---

function signedIndex(index, privateKey) {
  const bytes = Buffer.from(JSON.stringify(index));
  return { index: bytes, signature: crypto.sign(null, bytes, privateKey).toString("base64") };
}

const COMMIT = "a".repeat(40);
const INDEX = { plugins: { hello: { versions: [{ version: "1.0.0", source: { git: "https://github.com/noyau/hello.git", commit: COMMIT } }] } } };

test("registry: the embedded key is Ed25519 and refuses an index signed by any other key", () => {
  assert.equal(crypto.createPublicKey(REGISTRY_PUBLIC_KEY).asymmetricKeyType, "ed25519");
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const { index, signature } = signedIndex(INDEX, privateKey);
  assert.throws(() => verifyRegistryIndex(index, signature), /signature/i);
  assert.throws(() => verifyRegistryIndex(index, signature, { publicKey: null }), /not configured/);
});

test("registry: only getnoyau sources may use the reserved noyau- prefix", async () => {
  const { validateManifest } = await import("../packages/shared/plugin-manifest.js");
  const manifest = { manifestVersion: 1, id: "noyau-budget", name: "Budget", version: "1.0.0", author: { name: "Noyau" }, license: "AGPL-3.0-only", noyau: ">=0.1.0", contributes: {} };
  assert.equal(validateManifest(manifest).ok, false);
  assert.equal(validateManifest(manifest, { official: true }).ok, true);
  assert.ok(OFFICIAL_SOURCE.test("https://github.com/getnoyau/noyau-budget.git"));
  for (const url of ["https://github.com/getnoyau-evil/x", "https://github.com/atlas/getnoyau", "https://github.com/getnoyau/x/../y", "https://github.com/getnoyau/..", "http://github.com/getnoyau/x"]) assert.equal(OFFICIAL_SOURCE.test(url), false, url);
});

test("registry: fetch refuses redirects, errors and oversized answers", async () => {
  const seen = [];
  const ok = (body) => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from(body) });
  const got = await fetchRegistryIndex({ url: "https://example.test/index.json", fetchImpl: async (url, init) => { seen.push([url, init.redirect]); return ok(url.endsWith(".sig") ? "c2ln" : "{}"); } });
  assert.deepEqual(seen, [["https://example.test/index.json", "error"], ["https://example.test/index.json.sig", "error"]]);
  assert.equal(got.signature, "c2ln");
  await assert.rejects(fetchRegistryIndex({ fetchImpl: async () => ({ ok: false, status: 404 }) }), /unavailable/);
  await assert.rejects(fetchRegistryIndex({ fetchImpl: async () => { throw new Error("offline"); } }), /injoignable/);
  await assert.rejects(fetchRegistryIndex({ fetchImpl: async () => ok(Buffer.alloc(6 * 1024 * 1024)) }), /too large/);
});

test("registry: bad signature, other key, or edited index is refused", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const other = crypto.generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const { index, signature } = signedIndex(INDEX, privateKey);
  assert.deepEqual(verifyRegistryIndex(index, signature, { publicKey: pem }), INDEX);
  assert.throws(() => verifyRegistryIndex(index, signedIndex(INDEX, other.privateKey).signature, { publicKey: pem }), /Invalid registry signature/);
  const edited = Buffer.from(index.toString().replace(COMMIT, "b".repeat(40)));
  assert.throws(() => verifyRegistryIndex(edited, signature, { publicKey: pem }), /Invalid registry signature/);
  assert.throws(() => verifyRegistryIndex(index, "", { publicKey: pem }), /Invalid registry signature/);
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
  assert.throws(() => verifyRegistryIndex(index, signature, { publicKey: rsa }), /Ed25519/);
});

test("registry: entries without a full commit hash are refused", () => {
  const entry = (source) => ({ plugins: { hello: { versions: [{ version: "1.0.0", source }] } } });
  assert.equal(registryRelease(INDEX, "hello").commit, COMMIT);
  assert.throws(() => registryRelease(entry({ git: "https://github.com/noyau/hello.git" }), "hello"), /pinned commit/);
  assert.throws(() => registryRelease(entry({ git: "https://github.com/noyau/hello.git", commit: "main" }), "hello"), /pinned commit/);
  assert.throws(() => registryRelease(entry({ git: "https://github.com/noyau/hello.git", commit: "abc1234" }), "hello"), /pinned commit/);
  assert.throws(() => registryRelease(entry({ git: "git://github.com/noyau/hello.git", commit: COMMIT }), "hello"), /Git source/);
  assert.throws(() => registryRelease(INDEX, "hello", "9.9.9"), /Version absente/);
  assert.throws(() => registryRelease(INDEX, "__proto__"), /absent du registre/);
});

test("registry: install stages exactly the pinned commit and checks the manifest", async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const signed = signedIndex(INDEX, privateKey);
  const staging = await tempDir(t, "noyau-registry-stage-");
  const asked = [];
  const stage = (manifest) => async (source, dir) => { asked.push(source); const out = path.join(dir, "pkg"); await fs.mkdir(out, { recursive: true }); return { dir: out, manifest }; };
  const staged = await stageRegistryPlugin({ ...signed, id: "hello", version: "1.0.0" }, staging, { publicKey, stage: stage({ id: "hello", version: "1.0.0" }) });
  assert.deepEqual(asked[0], { kind: "git", url: "https://github.com/noyau/hello.git", commit: COMMIT });
  assert.equal(staged.registry.verified, true);
  await assert.rejects(stageRegistryPlugin({ ...signed, id: "hello" }, staging, { publicKey, stage: stage({ id: "hello", version: "1.0.1" }) }), /ne correspond pas/);
  await assert.rejects(fs.access(path.join(staging, "pkg")));
  await assert.rejects(stageRegistryPlugin({ ...signed, signature: signedIndex(INDEX, crypto.generateKeyPairSync("ed25519").privateKey).signature, id: "hello" }, staging, { publicKey, stage: stage({ id: "hello", version: "1.0.0" }) }), /signature/i);
  assert.equal(asked.length, 2);
});

test("registry: checkout refuses a wrong commit and a HEAD that differs from the pin", async (t) => {
  const root = await tempDir(t, "noyau-registry-git-");
  const repo = path.join(root, "repo");
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  await fs.mkdir(repo);
  git("init", "-q");
  await fs.writeFile(path.join(repo, "a.txt"), "one");
  git("add", "."); git("commit", "-qm", "one");
  const first = git("rev-parse", "HEAD");
  await fs.writeFile(path.join(repo, "a.txt"), "two");
  git("commit", "-qam", "two");
  const second = git("rev-parse", "HEAD");
  const options = { validateUrl: async (url) => url, protocols: ["file"] };
  const url = `file://${repo}`;

  const pinned = path.join(root, "pinned");
  assert.equal(await checkoutPinnedCommit(url, first, pinned, options), first);
  assert.equal(await fs.readFile(path.join(pinned, "a.txt"), "utf8"), "one");
  await assert.rejects(fs.access(path.join(pinned, ".git")));

  await assert.rejects(checkoutPinnedCommit(url, "0".repeat(40), path.join(root, "missing"), options));
  await assert.rejects(checkoutPinnedCommit(url, "main", path.join(root, "branch"), options), /Invalid pinned commit/);
  await assert.rejects(checkoutPinnedCommit(url, first.slice(0, 12), path.join(root, "short"), options), /Invalid pinned commit/);
  assert.equal(await assertPinnedHead(repo, second), second);
  await assert.rejects(assertPinnedHead(repo, first), /Commit inattendu/);
});
