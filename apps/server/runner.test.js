// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { RELEASE_SIGNING_KEY, bundleManifest } from "../runner/protocol.mjs";
import { Runner, pair, readConfig } from "../runner/noyau-runner.mjs";
import { WebSocketClient } from "../runner/ws-client.mjs";
import { RunnerHub } from "./runner-hub.js";
import { RunnerMcp } from "./runner-mcp.js";
import { certificatePin, installScript, runnerBundle, runnerPublicRoutes, runnerRoutes } from "./runner-routes.js";
import { RunnerService, runnerAccess } from "./runner-service.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-runner-"));
const until = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = await check(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 20)); }
  throw new Error("Délai dépassé.");
};

test("pairing: single-use code, hashed token, limited attempts", async () => {
  const dir = await temporary();
  let now = 1_000_000;
  const service = new RunnerService({ dataDir: dir, now: () => now });
  await service.load();
  const { code } = service.createCode("alex");
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const result = await service.pair(code.toLowerCase().replace("-", " "), { name: "Atelier", hostname: "atlas", os: "linux" }, "10.0.0.2");
  assert.match(result.token, /^nyr_[a-f0-9]{16}_/);
  await assert.rejects(service.pair(code, {}, "10.0.0.2"), { publicCode: "runner-pairing-code-invalid" });
  const stored = await fs.readFile(path.join(dir, "runners", "runners.json"), "utf8");
  assert.ok(!stored.includes(result.token.slice(`nyr_${result.id}_`.length)), "le secret ne doit jamais être stocké en clair");
  assert.equal(service.authenticate(result.token)?.id, result.id);
  assert.equal(service.authenticate(`${result.token.slice(0, -1)}${result.token.endsWith("A") ? "B" : "A"}`), null);
  assert.equal(service.authenticate("nyk_abc"), null);

  const late = service.createCode("alex");
  now += 11 * 60_000;
  await assert.rejects(service.pair(late.code, {}, "x"), { publicCode: "runner-pairing-code-invalid" });
  for (let index = 0; index < 9; index += 1) await assert.rejects(service.pair("AAAA-AAAA", {}, "x"), { publicCode: "runner-pairing-code-invalid" });
  await assert.rejects(service.pair("AAAA-AAAA", {}, "x"), { publicCode: "runner-pairing-rate-limit" });

  assert.equal(service.list("alex").length, 1);
  assert.equal(service.list("sam").length, 0);
  assert.throws(() => service.require(result.id, "sam"), { publicCode: "runner-not-found" });
  await service.update(result.id, "alex", { sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });
  assert.equal(runnerAccess(service.get(result.id), "sam"), "write");
  await assert.rejects(service.revoke(result.id, "sam"), { publicCode: "runner-owner-required" });
  await service.revoke(result.id, "alex");
  assert.equal(service.authenticate(result.token), null);
  const audit = await service.history(result.id);
  assert.deepEqual(audit.map((entry) => entry.event), ["revoke", "pair"]);

  now += 11 * 60_000;
  const kept = await service.pair(service.createCode("sam").code, {}, "y");
  const gone = await service.pair(service.createCode("alex").code, {}, "y");
  const unused = service.createCode("alex");
  assert.deepEqual(await service.removeProfile("alex"), [gone.id], "deleted account: its machines are unpaired");
  assert.equal(service.authenticate(gone.token), null);
  await assert.rejects(service.pair(unused.code, {}, "y"), { publicCode: "runner-pairing-code-invalid" });
  assert.equal(service.authenticate(kept.token)?.id, kept.id);
});

async function startNoyau({ tls = null, pin: fixedPin = null, bundle: fixedBundle = null } = {}) {
  const dataDir = await temporary();
  const service = new RunnerService({ dataDir });
  await service.load();
  const bundle = fixedBundle || await runnerBundle();
  const hub = new RunnerHub({ service, bundle: () => ({ hash: bundle.hash }), pingMs: 50 });
  const mcp = new RunnerMcp({ service, hub });
  const app = express();
  app.use(express.json());
  const pin = () => tls?.pin || fixedPin;
  app.use("/api/runners", runnerPublicRoutes({ service, bundle: async () => bundle, pin }));
  app.use("/api", (request, _response, next) => {
    request.profile = { id: request.headers["x-profile"] || "alex" };
    if (request.headers["x-scope"]) Object.assign(request, { apiTokenId: "t1", apiTokenScope: request.headers["x-scope"] });
    next();
  });
  app.use("/api/runners", runnerRoutes({ service, hub, mcp, pin }));
  const server = tls ? https.createServer({ key: tls.key, cert: tls.cert }, app) : http.createServer(app);
  server.on("upgrade", (request, socket, head) => hub.handleUpgrade(request, socket, head));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `${tls ? "https" : "http"}://127.0.0.1:${server.address().port}`;
  const api = async (method, pathname, body, profile = "alex", extra = {}) => {
    const response = await fetch(`${url}${pathname}`, { method, headers: { "content-type": "application/json", "x-profile": profile, ...extra }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  return { service, hub, mcp, server, url, api, dataDir, close: () => { mcp.close(); hub.close(); server.closeAllConnections?.(); server.close(); } };
}

test("an unknown token is refused at the handshake", async (t) => {
  const noyau = await startNoyau();
  onTeardown(t, () => noyau.close());
  await assert.rejects(WebSocketClient.connect(`${noyau.url.replace("http", "ws")}/ws/runner`, { headers: { Authorization: `Bearer nyr_${"a".repeat(16)}_${"b".repeat(43)}` } }), (error) => error.status === 401);
  const exits = [];
  const runner = new Runner({ config: { url: noyau.url, token: "nyr_0000000000000000_x", resources: [] }, log: () => {}, exit: (code) => exits.push(code) });
  await runner.start();
  assert.deepEqual(exits, [78]);
});

test("TLS: the runner accepts the pinned fingerprint and refuses another key", async (t) => {
  const dir = await temporary();
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=Noyau Atlas", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const pem = await fs.readFile(cert, "utf8");
  const tls = { key: await fs.readFile(key), cert: pem, pin: certificatePin(pem) };
  const noyau = await startNoyau({ tls });
  onTeardown(t, () => noyau.close());
  const code = noyau.service.createCode("alex").code;
  const configPath = path.join(dir, "config.json");
  await assert.rejects(pair({ url: noyau.url, code, configPath }), { code: "TLS_PIN" });
  await assert.rejects(pair({ url: noyau.url, code, pin: "sha256//AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", configPath }), { code: "TLS_PIN" });
  const paired = await pair({ url: noyau.url, code, pin: tls.pin, configPath });
  assert.ok(paired.id);
  const runner = new Runner({ config: await readConfig(configPath), log: () => {}, exit: () => {} });
  onTeardown(t, () => runner.stop());
  void runner.start();
  await until(() => noyau.hub.status(paired.id).online);
  const script = installScript({ url: noyau.url, pin: tls.pin });
  assert.ok(script.includes(`--pinnedpubkey '${tls.pin}' -k`));
});

const RUNNER_SOURCE = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "runner");

// Throwaway release key and the current runner files signed with it, as the release script does.
async function signedBundle(t) {
  const dir = await temporary();
  onTeardown(t, () => removeTempDir(dir));
  const key = path.join(dir, "release");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key]);
  const bundle = await runnerBundle();
  await fs.writeFile(path.join(dir, "manifest"), await bundleManifest(async (name) => bundle.contents[name]));
  execFileSync("ssh-keygen", ["-Y", "sign", "-q", "-f", key, "-n", "noyau-runner", path.join(dir, "manifest")]);
  return { bundle: { ...bundle, signature: await fs.readFile(path.join(dir, "manifest.sig")) }, publicKey: (await fs.readFile(`${key}.pub`, "utf8")).trim() };
}

// Old runner copy whose hash differs from the one Noyau announces.
async function outdatedRunner(t, noyau, { autoUpdate, releaseKey } = {}) {
  const dir = await temporary();
  onTeardown(t, () => removeTempDir(dir));
  for (const name of ["protocol.mjs", "ws-client.mjs", "noyau-runner.mjs"]) await fs.copyFile(path.join(RUNNER_SOURCE, name), path.join(dir, name));
  await fs.appendFile(path.join(dir, "noyau-runner.mjs"), "\n// ancienne version\n");
  const configPath = path.join(dir, "config.json");
  const paired = await pair({ url: noyau.url, code: noyau.service.createCode("alex").code, configPath });
  const config = await readConfig(configPath);
  if (autoUpdate !== undefined) config.autoUpdate = autoUpdate;
  const logs = [];
  const exits = [];
  const runner = new Runner({ config, dir, log: (line) => logs.push(line), exit: (value) => exits.push(value), releaseKey });
  onTeardown(t, () => runner.stop());
  void runner.start();
  return { dir, paired, config, logs, exits, runner };
}

test("auto-update: unsigned package or signed by another key, refused without writing anything", async (t) => {
  const { bundle, publicKey } = await signedBundle(t);
  for (const [served, releaseKey, reason] of [[{ ...bundle, signature: null }, publicKey, /package offered by Noyau is unsigned/], [bundle, RELEASE_SIGNING_KEY, /Noyau release key/]]) {
    const noyau = await startNoyau({ bundle: served });
    onTeardown(t, () => noyau.close());
    const old = await outdatedRunner(t, noyau, { autoUpdate: true, releaseKey });
    await until(() => old.logs.some((line) => /Update failed/.test(line)));
    assert.match(old.logs.find((line) => /Update failed/.test(line)), reason);
    assert.deepEqual(old.exits, []);
    assert.match(await fs.readFile(path.join(old.dir, "noyau-runner.mjs"), "utf8"), /ancienne version/);
    assert.deepEqual((await fs.readdir(old.dir)).filter((name) => name.endsWith(".new")), []);
  }
});

