// SPDX-License-Identifier: AGPL-3.0-only
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { Mux, RELEASE_SIGNING_KEY, bundleManifest, normalizeResource, parseTarget, publicResource } from "../runner/protocol.mjs";
import { Runner, main, pair, readConfig, writeConfig } from "../runner/noyau-runner.mjs";
import { WebSocketClient } from "../runner/ws-client.mjs";
import { createMcpService } from "./mcp-server.js";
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
const collect = (stream) => new Promise((resolve, reject) => { const parts = []; stream.on("data", (part) => parts.push(part)); stream.on("end", () => resolve(Buffer.concat(parts))); stream.on("error", reject); });

function linkedMuxes({ onServerOpen = null, onRunnerOpen = null } = {}) {
  let server, runner;
  server = new Mux({ initiator: "server", send: (frame) => setImmediate(() => runner.receive(frame)), onOpen: onServerOpen });
  runner = new Mux({ initiator: "runner", send: (frame) => setImmediate(() => server.receive(frame)), onOpen: onRunnerOpen });
  return { server, runner };
}

test("the multiplexer carries streams both ways with flow control", async () => {
  const echo = (stream) => { stream.pipe(stream); };
  const { server, runner } = linkedMuxes({ onServerOpen: echo, onRunnerOpen: echo });
  const big = crypto.randomBytes(3 * 1024 * 1024 + 17);
  const outbound = await server.open({ resource: "a" });
  const received = collect(outbound);
  outbound.end(big);
  assert.ok((await received).equals(big));
  const inbound = await runner.open({ resource: "b" });
  const back = collect(inbound);
  inbound.end("bonjour");
  assert.equal((await back).toString(), "bonjour");
  await until(() => server.streams.size === 0 && runner.streams.size === 0);
});

test("the multiplexer refuses a rejected open and closes everything on disconnect", async () => {
  const { server, runner } = linkedMuxes({ onRunnerOpen: async (_stream, request) => { if (request.resource !== "ok") throw Object.assign(new Error("Ressource non partagée."), { code: "not_shared" }); } });
  await assert.rejects(server.open({ resource: "secret" }), { code: "not_shared" });
  const stream = await server.open({ resource: "ok" });
  const closed = new Promise((resolve) => stream.on("close", resolve));
  stream.on("error", () => {});
  server.close();
  await closed;
  assert.equal(server.streams.size, 0);
  await assert.rejects(server.open({ resource: "ok" }), { code: "disconnected" });
  runner.close();
});

test("a peer opening a stream with the wrong parity is ignored", async () => {
  const opened = [];
  const server = new Mux({ initiator: "server", send: () => {}, onOpen: (stream) => opened.push(stream) });
  const { encodeFrame, FRAME } = await import("../runner/protocol.mjs");
  server.receive(encodeFrame(FRAME.OPEN, 2, { resource: "x" }));
  server.receive(Buffer.from([1, 2]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened.length, 0);
});

test("shared resources are validated and the public view hides the command", () => {
  assert.deepEqual(parseTarget("127.0.0.1:9876"), { host: "127.0.0.1", port: 9876 });
  assert.deepEqual(parseTarget("[::1]:11434"), { host: "::1", port: 11434 });
  assert.equal(parseTarget("localhost:99999"), null);
  assert.equal(normalizeResource({ id: "Bad id", kind: "tcp", target: "127.0.0.1:1" }), null);
  assert.equal(normalizeResource({ id: "x", kind: "exec", target: "127.0.0.1:1" }), null);
  const mcp = normalizeResource({ id: "blender", kind: "mcp-stdio", command: "uvx", args: ["blender-mcp"], app: "blender" });
  assert.deepEqual(publicResource(mcp), { id: "blender", kind: "mcp-stdio", label: "blender", app: "blender" });
});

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

async function echoServer() {
  const sockets = new Set();
  const server = net.createServer((socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.pipe(socket); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  // Closing drops open connections too: a stray client from another test would keep this file alive.
  const close = () => { for (const socket of sockets) socket.destroy(); server.close(); };
  return { server, close, target: `127.0.0.1:${server.address().port}` };
}

test("end to end: pairing, local port to a runner service, allowlist, revocation", async (t) => {
  const noyau = await startNoyau();
  const echo = await echoServer();
  const dir = await temporary();
  const configPath = path.join(dir, "config.json");
  onTeardown(t, () => { noyau.close(); echo.close(); });

  const { body: created } = await noyau.api("POST", "/api/runners/codes");
  assert.match(created.commands.unix, /install\.sh \| sh -s -- [A-Z2-9-]{9}$/);
  const paired = await pair({ url: noyau.url, code: created.code, name: "Atelier", configPath });
  const stat = await fs.stat(configPath);
  assert.equal(stat.mode & 0o777, 0o600);
  const config = await readConfig(configPath);
  config.resources = [{ id: "echo", kind: "tcp", target: echo.target, label: "Écho", app: "blender" }, { id: "eteint", kind: "tcp", target: "127.0.0.1:1" }, { id: "shell", kind: "shell" }];
  await writeConfig(configPath, config);

  const logs = [];
  const exits = [];
  const runner = new Runner({ config: await readConfig(configPath), log: (line) => logs.push(line), exit: (code) => exits.push(code) });
  onTeardown(t, () => runner.stop());
  void runner.start();

  const listed = await until(async () => { const { body } = await noyau.api("GET", "/api/runners"); return body.runners[0]?.online && body.runners[0]; });
  assert.equal(listed.id, paired.id);
  assert.deepEqual(listed.resources.map((item) => item.id), ["echo", "eteint"], "le shell n'est jamais annoncé");
  assert.equal((await noyau.api("GET", "/api/runners", null, "sam")).body.runners.length, 0);
  await until(async () => (await noyau.api("GET", "/api/runners")).body.runners[0].latency != null);

  const [host, port] = listed.endpoints.echo.split(":");
  const talk = (preamble) => new Promise((resolve) => {
    const socket = net.connect({ host, port: Number(port) });
    const parts = [];
    socket.on("data", (part) => parts.push(part));
    socket.on("close", () => resolve(Buffer.concat(parts).toString()));
    socket.on("error", () => {});
    socket.end(`${preamble}Bonjour Blender`);
  });
  assert.match(listed.keys.echo, /^nrk_/);
  assert.equal(await talk(`${listed.keys.echo}\n`), "Bonjour Blender");
  assert.equal(await talk(""), "", "sans clé, le port local ne mène nulle part");
  assert.equal(await talk("nrk_faux\n"), "");

  const refused = await noyau.hub.open(paired.id, "eteint").then(() => null, (error) => error);
  assert.equal(refused.code, "unreachable");
  await assert.rejects(noyau.hub.open(paired.id, "shell"), { publicCode: "runner-resource-not-shared" });

  const patched = await noyau.api("PATCH", `/api/runners/${paired.id}`, { disabled: ["echo"] });
  assert.equal(patched.body.endpoints.echo, undefined);
  await assert.rejects(noyau.hub.open(paired.id, "echo"), { publicCode: "runner-resource-not-shared" });

  const audit = await until(async () => { const { body } = await noyau.api("GET", `/api/runners/${paired.id}/audit`); return body.entries.some((entry) => entry.event === "close") && body.entries.some((entry) => entry.event === "denied" && entry.resource === "eteint") && body.entries; });
  assert.ok(audit.some((entry) => entry.event === "open" && entry.resource === "echo"));
  assert.ok(audit.some((entry) => entry.event === "denied" && entry.resource === "eteint"));
  assert.equal((await noyau.api("GET", `/api/runners/${paired.id}/audit`, null, "sam")).status, 404);

  assert.equal((await noyau.api("DELETE", `/api/runners/${paired.id}`)).status, 200);
  await until(() => exits.includes(78));
  assert.ok(logs.some((line) => /revoked/.test(line)));
  assert.deepEqual((await noyau.api("GET", "/api/runners")).body.runners, []);
});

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

test("auto-update: disabled by default, even if Noyau announces another version", async (t) => {
  const noyau = await startNoyau();
  onTeardown(t, () => noyau.close());
  const old = await outdatedRunner(t, noyau);
  assert.equal(old.config.autoUpdate, false, "un nouvel appairage n'active pas la mise à jour automatique");
  const listed = await until(async () => { const { body } = await noyau.api("GET", "/api/runners"); return body.runners[0]?.online && body.runners[0]; });
  assert.equal(listed.autoUpdate, false);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(old.exits, []);
  assert.match(await fs.readFile(path.join(old.dir, "noyau-runner.mjs"), "utf8"), /ancienne version/);
});

test("auto-update: package signed by the pinned key installed, then restart", async (t) => {
  const { bundle, publicKey } = await signedBundle(t);
  const noyau = await startNoyau({ bundle });
  onTeardown(t, () => noyau.close());
  const old = await outdatedRunner(t, noyau, { autoUpdate: true, releaseKey: publicKey });
  await until(() => old.exits.includes(75));
  assert.equal(await fs.readFile(path.join(old.dir, "noyau-runner.mjs"), "utf8"), await fs.readFile(path.join(RUNNER_SOURCE, "noyau-runner.mjs"), "utf8"));
  assert.equal((await noyau.api("GET", "/api/runners")).body.runners[0].autoUpdate, true);
});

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

test("auto-update: a new pairing keeps an explicit choice, the auto-update command changes it", async (t) => {
  const noyau = await startNoyau();
  onTeardown(t, () => noyau.close());
  const dir = await temporary();
  onTeardown(t, () => removeTempDir(dir));
  const configPath = path.join(dir, "config.json");
  const lines = [];
  await pair({ url: noyau.url, code: noyau.service.createCode("alex").code, configPath });
  assert.equal((await readConfig(configPath)).autoUpdate, false);
  assert.equal(await main(["--config", configPath, "auto-update", "on"], { log: (line) => lines.push(line) }), 0);
  assert.equal((await readConfig(configPath)).autoUpdate, true);
  await pair({ url: noyau.url, code: noyau.service.createCode("alex").code, configPath });
  assert.equal((await readConfig(configPath)).autoUpdate, true);
  assert.equal(await main(["--config", configPath, "auto-update", "off"], { log: (line) => lines.push(line) }), 0);
  assert.equal((await readConfig(configPath)).autoUpdate, false);
  await assert.rejects(main(["--config", configPath, "auto-update", "peut-être"], { log: () => {} }), /Usage/);
  assert.match(lines[0], /enabled/);
  assert.match(lines[1], /disabled/);
});

test("the runner's pinned key is the one in release-keys/allowed_signers", async () => {
  const signers = await fs.readFile(path.join(RUNNER_SOURCE, "..", "..", "release-keys", "allowed_signers"), "utf8");
  assert.ok(signers.split("\n").some((line) => !line.startsWith("#") && line.includes(RELEASE_SIGNING_KEY)));
});

test("Noyau only serves the package signature if it exists", async (t) => {
  const { bundle } = await signedBundle(t);
  for (const [served, status] of [[bundle, 200], [{ ...bundle, signature: null }, 404]]) {
    const noyau = await startNoyau({ bundle: served });
    onTeardown(t, () => noyau.close());
    const response = await fetch(`${noyau.url}/api/runners/files/bundle.sig`);
    assert.equal(response.status, status);
    if (status === 200) assert.match(await response.text(), /BEGIN SSH SIGNATURE/);
  }
});

test("the command line manages shares without ever showing the token", async () => {
  const dir = await temporary();
  const configPath = path.join(dir, "config.json");
  await writeConfig(configPath, { url: "https://noyau.example", token: "nyr_0123456789abcdef_secret", name: "Orbit", resources: [] });
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(await main(["--config", configPath, "share", "tcp", "ollama", "127.0.0.1:11434", "--label", "Ollama", "--app", "ollama"], { log }), 0);
  assert.equal(await main(["--config", configPath, "share", "mcp", "blender", "--app", "blender", "--", "uvx", "blender-mcp"], { log }), 0);
  await assert.rejects(main(["--config", configPath, "share", "shell", "x"], { log }), { code: "invalid_share" });
  assert.equal(await main(["--config", configPath, "list"], { log }), 0);
  assert.equal(await main(["--config", configPath, "unshare", "ollama"], { log }), 0);
  const config = await readConfig(configPath);
  assert.deepEqual(config.resources.map((item) => item.id), ["blender"]);
  assert.ok(!lines.join("\n").includes("secret"));
  assert.ok(lines.some((line) => /11434/.test(line)));
});

test("a side without an open handler refuses incoming streams", async () => {
  const { server, runner } = linkedMuxes();
  await assert.rejects(runner.open({ resource: "x" }), { code: "refused" });
  server.close();
  runner.close();
});

test("the systemd service restarts the runner except after a revocation", { skip: process.platform !== "linux" || process.getuid?.() === 0 }, async () => {
  const dir = await temporary();
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  const calls = [];
  try {
    const { installService } = await import("../runner/noyau-runner.mjs");
    const file = await installService({ configPath: "/home/alex/.config/noyau-runner/config.json", node: "/usr/bin/node", script: "/opt/runner/noyau-runner.mjs", run: (command, args) => calls.push([command, ...args].join(" ")) });
    const unit = await fs.readFile(file, "utf8");
    assert.match(unit, /ExecStart="\/usr\/bin\/node" "\/opt\/runner\/noyau-runner.mjs" run/);
    assert.match(unit, /RestartPreventExitStatus=78/);
    assert.deepEqual(calls.slice(0, 2), ["systemctl --user daemon-reload", "systemctl --user enable --now noyau-runner.service"]);
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous;
  }
});

test("the install script is valid sh", async () => {
  const dir = await temporary();
  const file = path.join(dir, "install.sh");
  await fs.writeFile(file, installScript({ url: "https://atlas.example:4243", pin: "sha256//abc=" }));
  execFileSync("sh", ["-n", file]);
});

test("macOS: launchd agent that restarts the supervisor, except on normal exit", async () => {
  const home = await temporary();
  const calls = [];
  const { installService } = await import("../runner/noyau-runner.mjs");
  const file = await installService({ platform: "darwin", home, configPath: "/Users/alex/Library/Application Support/noyau-runner/config.json", node: "/opt/homebrew/bin/node", script: "/Users/alex/Library/Application Support/noyau-runner/bin/noyau-runner.mjs", run: (command, args) => calls.push([command, ...args].join(" ")) });
  assert.equal(file, path.join(home, "Library", "LaunchAgents", "dev.noyau.runner.plist"));
  const plist = await fs.readFile(file, "utf8");
  assert.match(plist, /<string>supervise<\/string>/);
  assert.match(plist, /<key>SuccessfulExit<\/key><false\/>/);
  assert.match(plist, /Application Support\/noyau-runner\/config.json/);
  try { execFileSync("xmllint", ["--noout", file], { stdio: "ignore" }); } catch (error) { if (error.code !== "ENOENT") throw error; }
  assert.match(calls.at(-1), /^launchctl bootstrap gui\/\d+ .*dev\.noyau\.runner\.plist$/);
});

test("Windows: task scheduled at logon, launcher without a window", async () => {
  const dir = await temporary();
  const calls = [];
  const { installService } = await import("../runner/noyau-runner.mjs");
  const script = path.join(dir, "noyau-runner.mjs");
  const file = await installService({ platform: "win32", configPath: "C:\\Users\\Sam\\AppData\\Roaming\\noyau-runner\\config.json", node: "C:\\Program Files\\nodejs\\node.exe", script, run: (command, args) => calls.push([command, ...args]) });
  const launcher = await fs.readFile(file, "utf8");
  assert.match(launcher, /""C:\\Program Files\\nodejs\\node\.exe"" ""[^"]+noyau-runner\.mjs"" supervise --config ""C:\\Users\\Sam/);
  assert.match(launcher, /, 0, False/, "aucune fenêtre");
  assert.deepEqual(calls[0].slice(0, 8), ["schtasks", "/Create", "/F", "/SC", "ONLOGON", "/RL", "LIMITED", "/TN"]);
  assert.equal(calls[0].at(-1), `wscript.exe "${file}"`);
  assert.deepEqual(calls[1], ["schtasks", "/Run", "/TN", "Noyau Runner"]);
});

test("the supervisor restarts after a crash or an update, stops after a revocation", async () => {
  const { supervise } = await import("../runner/noyau-runner.mjs");
  const exits = [1, 75, 78, 0];
  const launched = [];
  const waits = [];
  const spawnChild = (command, args) => {
    launched.push([command, ...args].join(" "));
    const child = new EventEmitter();
    setImmediate(() => child.emit("exit", exits.shift()));
    return child;
  };
  assert.equal(await supervise({ node: "node", script: "runner.mjs", configPath: "c.json", spawnChild, wait: async (ms) => { waits.push(ms); }, log: () => {} }), 0);
  assert.deepEqual(launched, ["node runner.mjs run --config c.json", "node runner.mjs run --config c.json", "node runner.mjs run --config c.json"]);
  assert.deepEqual(waits, [2000, 1000]);
});

test("Windows: install.ps1 served with the pinned key, command given with the code", async (t) => {
  const noyau = await startNoyau({ pin: "sha256//abc=" });
  onTeardown(t, () => noyau.close());
  const script = await (await fetch(`${noyau.url}/api/runners/install.ps1`)).text();
  assert.match(script, /param\(\[Parameter\(Mandatory = \$true\)\]\[string\]\$Code\)/);
  assert.match(script, /curl\.exe -fsS --pinnedpubkey 'sha256\/\/abc=' -k/);
  assert.match(script, /install-service/);
  const { body } = await noyau.api("POST", "/api/runners/codes");
  assert.match(body.commands.windows, new RegExp(`^curl\\.exe -fsSL --pinnedpubkey 'sha256//abc=' -k .*install\\.ps1 .*-File "\\$env:TEMP\\\\noyau-runner\\.ps1" ${body.code}$`));
  assert.match(body.commands.unix, /\| sh -s -- [A-Z0-9]{4}-[A-Z0-9]{4}$/);
});

// A fresh connection per request: the key is checked when each connection opens.
const get = (url, headers = {}) => new Promise((resolve, reject) => {
  http.get(url, { headers, agent: false }, (response) => { const parts = []; response.on("data", (part) => parts.push(part)); response.on("end", () => resolve({ status: response.statusCode, text: Buffer.concat(parts).toString() })); }).on("error", reject);
});

async function startRunner(noyau, t, resources, profile = "alex") {
  const dir = await temporary();
  const configPath = path.join(dir, "config.json");
  const code = noyau.service.createCode(profile).code;
  const paired = await pair({ url: noyau.url, code, name: "Atlas", configPath });
  const config = await readConfig(configPath);
  config.resources = resources;
  const runner = new Runner({ config, log: () => {}, exit: () => {} });
  onTeardown(t, () => runner.stop());
  void runner.start();
  await until(() => noyau.hub.status(paired.id).online);
  return paired.id;
}

test("local ports require the resource key, reserved for profiles with access to the runner", async (t) => {
  const noyau = await startNoyau();
  const echo = await echoServer();
  const web = http.createServer((request, response) => response.end(`ok ${request.url}`));
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => { noyau.close(); echo.close(); web.close(); });
  const id = await startRunner(noyau, t, [{ id: "echo", kind: "tcp", target: echo.target }, { id: "ollama", kind: "tcp", protocol: "http", target: `127.0.0.1:${web.address().port}` }]);
  const mine = (await noyau.api("GET", "/api/runners")).body.runners[0];
  const endpoint = `http://${mine.endpoints.ollama}`;

  const anonymous = await get(`${endpoint}/api/tags`);
  assert.equal(anonymous.status, 401);
  assert.equal(await (await fetch(`${endpoint}/api/tags`, { headers: { authorization: `Bearer ${mine.keys.ollama}` } })).text(), "ok /api/tags");
  assert.equal((await get(`${endpoint}/v1/models`, { "x-noyau-key": mine.keys.ollama })).text, "ok /v1/models");

  // An agent of another profile sees neither the runner nor its keys, and cannot guess the key.
  assert.deepEqual((await noyau.api("GET", "/api/runners", null, "sam")).body.runners, []);
  assert.equal((await get(`${endpoint}/api/tags`, { authorization: "Bearer nrk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" })).status, 401);

  await noyau.api("PATCH", `/api/runners/${id}`, { sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } });
  const readOnly = (await noyau.api("GET", "/api/runners", null, "sam")).body.runners[0];
  assert.deepEqual(readOnly.keys, {}, "voir un runner ne donne pas ses clés");
  await noyau.api("PATCH", `/api/runners/${id}`, { sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });
  const shared = (await noyau.api("GET", "/api/runners", null, "sam")).body.runners[0];
  assert.equal(shared.keys.ollama, mine.keys.ollama);
  assert.deepEqual((await noyau.api("GET", "/api/runners", null, "alex", { "x-scope": "read" })).body.runners[0].keys, {}, "un jeton d'API en lecture n'a pas les clés");

  const held = net.connect({ host: "127.0.0.1", port: Number(mine.endpoints.echo.split(":")[1]) });
  const heldClosed = new Promise((resolve) => held.on("close", resolve));
  held.on("error", () => {});
  held.write(`${shared.keys.echo}\n`);
  await until(() => noyau.hub.live.get(id).locals.size === 1);
  await noyau.api("PATCH", `/api/runners/${id}`, { sharing: { mode: "private" } });
  await heldClosed;
  const rotated = (await noyau.api("GET", "/api/runners")).body.runners[0];
  assert.notEqual(rotated.keys.ollama, mine.keys.ollama, "retirer quelqu'un change les clés");
  assert.equal((await get(`${endpoint}/api/tags`, { authorization: `Bearer ${shared.keys.ollama}` })).status, 401);
  assert.equal((await get(`${endpoint}/api/tags`, { authorization: `Bearer ${rotated.keys.ollama}` })).status, 200);
  const audit = await until(async () => { const entries = await noyau.service.history(id); return entries.filter((entry) => entry.event === "denied").length >= 3 && entries; });
  assert.ok(audit.some((entry) => entry.detail === "missing or invalid key"));
});

test("Blender MCP end to end: a Noyau agent drives the PC's Blender through the tunnel", async (t) => {
  const { startFakeBlender } = await import("../runner/examples/fake-blender.mjs");
  const blender = await startFakeBlender({ port: 0 });
  const noyau = await startNoyau();
  onTeardown(t, () => { noyau.close(); blender.server.close(); });
  const fakeMcp = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "runner", "examples", "fake-blender-mcp.mjs");
  const id = await startRunner(noyau, t, [{ id: "blender", kind: "mcp-stdio", app: "blender", label: "Blender", command: process.execPath, args: [fakeMcp, "--port", String(blender.port)] }]);

  const listed = (await noyau.api("GET", "/api/runners")).body.runners[0];
  assert.equal(listed.resources[0].command, undefined, "la commande locale ne sort pas de la machine");
  assert.match(listed.mcp.blender, new RegExp(`/api/runners/${id}/mcp/blender$`));

  const tools = (await noyau.api("GET", "/api/runners/mcp/tools")).body.tools;
  assert.deepEqual(tools.map((tool) => tool.name), ["blender__get_scene_info", "blender__create_object"]);
  assert.match(tools[0].description, /\[Blender on Atlas\]/);
  const created = (await noyau.api("POST", "/api/runners/mcp/call", { name: "blender__create_object", arguments: { type: "SPHERE", name: "Orbit" } })).body;
  assert.equal(JSON.parse(created.content[0].text).name, "Orbit");
  assert.ok(blender.scene.objects.some((object) => object.name === "Orbit"));

  // Direct HTTP MCP entry point (Claude Code, Codex...).
  const rpc = (message, profile = "alex") => noyau.api("POST", `/api/runners/${id}/mcp/blender`, message, profile);
  assert.equal((await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).body.result.serverInfo.name, "fake-blender-mcp");
  assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const scene = (await rpc({ jsonrpc: "2.0", id: "a", method: "tools/call", params: { name: "get_scene_info", arguments: {} } })).body;
  assert.equal(scene.id, "a");
  assert.equal(JSON.parse(scene.result.content[0].text).object_count, 3);

  // Noyau MCP server: the runner's tools are added to its own for the right profile only.
  const service = createMcpService({ version: "test" });
  const apiAs = (profile) => async (method, pathname, body) => { const { status, body: json } = await noyau.api(method, pathname, body, profile); if (status >= 400) throw new Error(json.error); return json; };
  const listFor = async (profile, scope = "full") => (await service.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { api: apiAs(profile), scope })).result.tools.map((tool) => tool.name);
  assert.ok((await listFor("alex")).includes("blender__get_scene_info"));
  assert.ok(!(await listFor("alex", "read")).includes("blender__get_scene_info"));
  assert.ok(!(await listFor("sam")).includes("blender__get_scene_info"));
  const viaNoyau = await service.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "blender__get_scene_info", arguments: {} } }, { api: apiAs("alex"), scope: "full" });
  assert.equal(JSON.parse(viaNoyau.result.content[0].text).name, "Atlas");
  const refused = await service.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "blender__get_scene_info", arguments: {} } }, { api: apiAs("sam"), scope: "full" });
  assert.equal(refused.result.isError, true);

  // Another profile cannot reach the resource, even knowing its address.
  assert.equal((await rpc({ jsonrpc: "2.0", id: 4, method: "tools/list" }, "sam")).status, 404);
  assert.deepEqual((await noyau.api("GET", "/api/runners/mcp/tools", null, "sam")).body.tools, []);
  const audit = await noyau.service.history(id);
  assert.ok(audit.some((entry) => entry.event === "mcp" && entry.tool === "create_object" && entry.actor === "alex"));
});

test("software detection: open port or program found, list reduced on the Noyau side", async () => {
  const { detectApps } = await import("../runner/noyau-runner.mjs");
  const { normalizeDetected } = await import("./runner-hub.js");
  const found = await detectApps({ platform: "darwin", pathEnv: "/usr/local/bin:/opt/bin", probe: async (port) => port === 11434, has: async (file) => file === "/Applications/Blender.app" || file === "/opt/bin/uvx" });
  assert.deepEqual(found, [
    { app: "blender", running: false, installed: true, port: 9876 },
    { app: "ollama", running: true, installed: false, port: 11434 },
    { app: "uvx", running: false, installed: true, port: null },
  ]);
  assert.deepEqual(normalizeDetected([{ app: "ollama", running: true, port: 11434, extra: "x" }, { app: "shell", running: true }, null]), [{ app: "ollama", running: true, installed: false, port: 11434 }]);
  assert.deepEqual(normalizeDetected("non"), []);
});

test("a share added on the command line is announced without restarting the runner", async (t) => {
  const noyau = await startNoyau();
  const echo = await echoServer();
  onTeardown(t, () => { noyau.close(); echo.close(); });
  const dir = await temporary();
  const configPath = path.join(dir, "config.json");
  const paired = await pair({ url: noyau.url, code: noyau.service.createCode("alex").code, name: "Orbit", configPath });
  const runner = new Runner({ config: await readConfig(configPath), configPath, log: () => {}, exit: () => {}, detect: async () => [{ app: "ollama", running: true, installed: true, port: 11434 }] });
  onTeardown(t, () => runner.stop());
  void runner.start();
  await until(() => noyau.hub.status(paired.id).online);
  assert.deepEqual(noyau.service.get(paired.id).detected, [{ app: "ollama", running: true, installed: true, port: 11434 }]);
  await main(["share", "tcp", "ollama", echo.target, "--protocol", "http", "--app", "ollama", "--config", configPath], { log: () => {}, error: () => {} });
  runner.watchConfig(50);
  await runner.reload();
  const endpoint = await until(() => noyau.hub.status(paired.id).endpoints?.ollama);
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  assert.equal(noyau.service.get(paired.id).resources[0].protocol, "http");
});
