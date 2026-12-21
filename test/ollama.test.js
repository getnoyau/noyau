// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OllamaService, DEFAULT_OLLAMA_URL, OLLAMA_SETUP, detectGpu, normalizeBaseUrl, pullCommand, suggestModels, validModelName } from "../apps/server/ollama.js";
import { EngineEnablement } from "../apps/server/engine-enablement.js";
import { startFakeOllama } from "../e2e/fake-ollama.mjs";

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-ollama-"));
const waitFor = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 10)); }
  throw new Error("timed out");
};

test("address and model name validated", () => {
  assert.equal(normalizeBaseUrl(""), DEFAULT_OLLAMA_URL);
  assert.equal(normalizeBaseUrl("gpu.lan:11434/"), "http://gpu.lan:11434");
  assert.equal(normalizeBaseUrl("https://orch.example/ollama/"), "https://orch.example/ollama");
  assert.throws(() => normalizeBaseUrl("ftp://x"), /http ou https/);
  assert.throws(() => normalizeBaseUrl("http://u:p@x"), /Put the key in the Key field/);
  assert.equal(validModelName(" qwen2.5-coder:7b "), "qwen2.5-coder:7b");
  assert.equal(validModelName("hf.co/user/model:Q4_K_M"), "hf.co/user/model:Q4_K_M");
  for (const bad of ["", "-x", "a b", "a;rm", "../x", "x".repeat(300)]) assert.throws(() => validModelName(bad), /Invalid model name/);
});

test("equivalent command, with OLLAMA_HOST if the address is not local", () => {
  assert.equal(pullCommand("qwen2.5-coder:7b", DEFAULT_OLLAMA_URL), "ollama pull qwen2.5-coder:7b");
  assert.equal(pullCommand("m", "http://gpu.lan:11434"), "OLLAMA_HOST=http://gpu.lan:11434 ollama pull m");
});

test("suggestions by VRAM: what fits first, from most capable to lightest", () => {
  const twelve = suggestModels(12, ["qwen2.5-coder:7b"]);
  assert.equal(twelve[0].vram, 12);
  assert.ok(twelve.filter((model) => model.fits).every((model) => model.vram <= 12));
  assert.equal(twelve.find((model) => model.name === "qwen2.5-coder:7b").installed, true);
  const index = twelve.findIndex((model) => !model.fits);
  assert.ok(twelve.slice(index).every((model) => !model.fits));
  const unknown = suggestModels(null);
  assert.equal(unknown[0].name, "qwen2.5-coder:1.5b");
  assert.equal(unknown[0].fits, null);
});

test("VRAM read by nvidia-smi, null without a card", async () => {
  assert.equal((await detectGpu({ run: async () => ({ stdout: "12288\n8192\n" }) })).vramGb, 12);
  // No sysfs either: a host with an AMD card would otherwise answer through /sys/class/drm.
  const none = async () => { throw new Error("ENOENT"); };
  assert.equal((await detectGpu({ run: none, platform: "linux", readFile: none, readdir: none })).vramGb, null);
});

test("installed models: size, family, quantization, context; key sent", async (t) => {
  const fake = await startFakeOllama({ key: "secret-k" });
  t.after(fake.close);
  const dir = await tempDir();
  const ollama = await new OllamaService({ file: path.join(dir, "ollama.json"), env: {}, run: async () => { throw new Error("no gpu"); } }).load();
  await ollama.configure({ baseUrl: fake.url });
  assert.equal((await ollama.status()).reachable, false, "without a key, refused");
  await ollama.configure({ apiKey: "secret-k" });
  assert.deepEqual(ollama.config(), { baseUrl: fake.url, custom: true, hasKey: true });
  assert.equal((await ollama.status()).version, "0.12.0");
  const models = await ollama.listModels();
  assert.deepEqual(models.map(({ modifiedAt, ...model }) => model)[0], { name: "qwen2.5-coder:7b", size: 4_683_087_332, family: "qwen2", parameterSize: "7.6B", quantization: "Q4_K_M", contextLength: 32768 });
  assert.equal(models[1].contextLength, 131072);
  const saved = JSON.parse(await fs.readFile(path.join(dir, "ollama.json"), "utf8"));
  assert.equal(saved.apiKey, "secret-k");
  assert.equal((await fs.stat(path.join(dir, "ollama.json"))).mode & 0o777, 0o600);
  const reloaded = await new OllamaService({ file: path.join(dir, "ollama.json"), env: {} }).load();
  assert.equal(reloaded.config().hasKey, true);
  await ollama.configure({ apiKey: "" });
  assert.equal(ollama.config().hasKey, false);
});

test("request returns the raw Response and forwards the signal", async (t) => {
  const fake = await startFakeOllama();
  t.after(fake.close);
  const ollama = new OllamaService({ env: { OLLAMA_HOST: fake.url } });
  const response = await ollama.request("/api/tags");
  assert.equal(response.bodyUsed, false);
  assert.ok(Array.isArray((await response.json()).models));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(ollama.request("/api/tags", { signal: controller.signal }), /abort/i);
});

test("download followed to the end, then deletion", async (t) => {
  const fake = await startFakeOllama({ stepMs: 5 });
  t.after(fake.close);
  const ollama = new OllamaService({ env: { OLLAMA_HOST: fake.url } });
  const started = ollama.startPull("qwen2.5-coder:1.5b");
  assert.equal(started.state, "running");
  assert.equal(started.controller, undefined, "the view does not expose the internal state");
  await ollama.pulls.get("qwen2.5-coder:1.5b").promise;
  const [done] = ollama.pullsView();
  assert.equal(done.state, "done");
  assert.equal(done.percent, 100);
  assert.ok((await ollama.listModels()).some((model) => model.name === "qwen2.5-coder:1.5b"));
  await ollama.removeModel("qwen2.5-coder:1.5b");
  assert.ok(!(await ollama.listModels()).some((model) => model.name === "qwen2.5-coder:1.5b"));
  await assert.rejects(ollama.removeModel("inconnu:1b"), /not found/);
});

test("download canceled and Ollama error surfaced", async (t) => {
  const fake = await startFakeOllama({ stepMs: 50, steps: 100 });
  t.after(fake.close);
  const ollama = new OllamaService({ env: { OLLAMA_HOST: fake.url } });
  ollama.startPull("gros:70b");
  await waitFor(() => ollama.pulls.get("gros:70b").percent > 0);
  assert.equal(ollama.cancelPull("gros:70b").state, "running");
  await ollama.pulls.get("gros:70b").promise;
  assert.equal(ollama.pullsView()[0].state, "cancelled");
  assert.throws(() => ollama.cancelPull("gros:70b"), /No download in progress/);
  ollama.dismissPull("gros:70b");
  assert.equal(ollama.pullsView().length, 0);
  ollama.startPull("absent:1b");
  await ollama.pulls.get("absent:1b").promise;
  const failed = ollama.pullsView()[0];
  assert.equal(failed.state, "error");
  assert.match(failed.error, /does not exist/);
});

test("Ollama injoignable : statut clair", async () => {
  const ollama = new OllamaService({ env: { OLLAMA_HOST: "http://127.0.0.1:9" } });
  const status = await ollama.status();
  assert.equal(status.reachable, false);
  assert.match(status.error, /Ollama unreachable/);
});

test("OpenCode config: Ollama provider with the installed models", async () => {
  const dir = await tempDir();
  const ollama = new OllamaService({ env: { OLLAMA_HOST: "http://127.0.0.1:11434" } });
  const file = await ollama.writeOpencodeConfig(path.join(dir, "opencode", "ollama.json"), [{ name: "qwen2.5-coder:7b" }]);
  const config = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(config.provider.ollama.options.baseURL, "http://127.0.0.1:11434/v1");
  assert.deepEqual(Object.keys(config.provider.ollama.models), ["qwen2.5-coder:7b"]);
});

test("engines: on by default if detected, admin choice kept", async () => {
  const dir = await tempDir();
  const file = path.join(dir, "engines.json");
  const detected = new Set(["claude", "codex"]);
  const enablement = await new EngineEnablement({ file, detected: (id) => detected.has(id) }).load();
  assert.equal(enablement.enabled("claude"), true);
  assert.equal(enablement.enabled("opencode"), false);
  assert.equal(enablement.enabled("shell"), true);
  await enablement.set("codex", false);
  await enablement.set("opencode", true);
  assert.deepEqual(enablement.disabled(["claude", "codex", "antigravity", "opencode"]), ["codex", "antigravity"]);
  const reloaded = await new EngineEnablement({ file, detected: (id) => detected.has(id) }).load();
  assert.equal(reloaded.enabled("codex"), false);
  assert.equal(reloaded.enabled("opencode"), true);
  await reloaded.set("codex", null);
  assert.equal(reloaded.enabled("codex"), true, "null makes the choice automatic");
  await assert.rejects(reloaded.set("../x", true), /Invalid engine/);
});

test("Administration > Engines routes: admins only, toggle logged, key never returned", async (t) => {
  const express = (await import("express")).default;
  const { engineAdminRoutes } = await import("../apps/server/engine-admin-routes.js");
  const fake = await startFakeOllama({ key: "k-secret" });
  t.after(fake.close);
  const dir = await tempDir();
  const ollama = new OllamaService({ file: path.join(dir, "ollama.json"), env: {}, run: async () => ({ stdout: "8192\n" }) });
  await ollama.configure({ baseUrl: fake.url, apiKey: "k-secret" });
  const enablement = new EngineEnablement({ detected: (id) => id === "claude" });
  const logged = [];
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.headers["x-profile"] }; next(); });
  app.use("/api/admin", engineAdminRoutes({ profiles: { isAdmin: (id) => id === "admin" }, audit: { record: (entry) => logged.push(entry) }, enablement, ollama, detected: (id) => id === "claude" }));
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const call = (route, profile, init = {}) => fetch(`${base}${route}`, { ...init, headers: { "content-type": "application/json", "x-profile": profile } });
  assert.equal((await call("/engines", "membre")).status, 403);
  const view = await (await call("/engines", "admin")).json();
  assert.equal(JSON.stringify(view).includes("k-secret"), false);
  assert.equal(view.engines.find((engine) => engine.id === "claude").enabled, true);
  assert.equal(view.engines.find((engine) => engine.id === "opencode").enabled, false);
  assert.equal(view.ollama.vram, 8);
  assert.equal(view.ollama.models.length, 2);
  assert.equal(view.ollama.suggestions[0].fits, true);
  assert.equal((await call("/engines/claude", "admin", { method: "PUT", body: JSON.stringify({ enabled: false }) })).status, 200);
  assert.equal(enablement.enabled("claude"), false);
  assert.equal(logged.at(-1).action, "engine.disabled");
  assert.equal((await call("/engines/inconnu", "admin", { method: "PUT", body: JSON.stringify({ enabled: false }) })).status, 404);
  assert.equal((await call("/ollama/pull", "admin", { method: "POST", body: JSON.stringify({ name: "a;rm -rf" }) })).status, 400);
  assert.equal((await call("/ollama/pull", "membre", { method: "POST", body: JSON.stringify({ name: "x:1b" }) })).status, 403);
});

test("carte graphique : NVIDIA, AMD (rocm-smi puis sysfs), Apple, Intel, aucune", async () => {
  const fail = async () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); };
  const noFiles = { readdir: async () => [], readFile: async () => { throw new Error("absent"); } };
  assert.deepEqual(await detectGpu({ platform: "linux", ...noFiles, run: async (cmd) => (cmd === "nvidia-smi" ? { stdout: "12288, NVIDIA GeForce RTX 3080 Ti\n" } : fail()) }), { kind: "nvidia", name: "NVIDIA GeForce RTX 3080 Ti", vramGb: 12, unified: false });
  const rocm = JSON.stringify({ card0: { "VRAM Total Memory (B)": String(16 * 1024 ** 3) } });
  assert.deepEqual(await detectGpu({ platform: "linux", ...noFiles, run: async (cmd) => (cmd === "rocm-smi" ? { stdout: rocm } : fail()) }), { kind: "amd", name: null, vramGb: 16, unified: false });
  const files = { "/sys/class/drm/card0/device/vendor": "0x8086\n", "/sys/class/drm/card1/device/vendor": "0x1002\n", "/sys/class/drm/card1/device/mem_info_vram_total": String(8 * 1024 ** 3) };
  const sysfs = { readdir: async () => ["card0", "card0-HDMI-A-1", "card1", "renderD128"], readFile: async (file) => { if (file in files) return files[file]; throw new Error("absent"); } };
  assert.deepEqual(await detectGpu({ platform: "linux", ...sysfs, run: fail }), { kind: "amd", name: null, vramGb: 8, unified: false });
  const intelOnly = { readdir: async () => ["card0"], readFile: async (file) => { if (file.endsWith("vendor")) return "0x8086"; throw new Error("absent"); } };
  assert.deepEqual(await detectGpu({ platform: "linux", ...intelOnly, run: fail }), { kind: "intel", name: null, vramGb: null, unified: false });
  const apple = async (cmd) => (cmd === "system_profiler" ? { stdout: JSON.stringify({ SPDisplaysDataType: [{ sppci_model: "Apple M2 Pro" }] }) } : cmd === "sysctl" ? { stdout: String(32 * 1024 ** 3) } : fail());
  assert.deepEqual(await detectGpu({ platform: "darwin", ...noFiles, run: apple }), { kind: "apple", name: "Apple M2 Pro", vramGb: 24, unified: true });
  assert.deepEqual(await detectGpu({ platform: "linux", ...noFiles, run: fail }), { kind: null, name: null, vramGb: null, unified: false });
});

test("Ollama missing: clear reason and install commands per system", async () => {
  const missing = new OllamaService({ env: { OLLAMA_HOST: "http://127.0.0.1:9" }, platform: "linux", run: async () => { throw Object.assign(new Error("spawn ollama ENOENT"), { code: "ENOENT" }); } });
  assert.equal((await missing.status()).reason, "unreachable");
  assert.deepEqual(await missing.installation(), { local: true, installed: false, platform: "linux", install: OLLAMA_SETUP.linux.install, start: OLLAMA_SETUP.linux.start, download: "https://ollama.com/download" });
  const stopped = new OllamaService({ env: { OLLAMA_HOST: "http://127.0.0.1:9" }, platform: "darwin", run: async () => ({ stdout: "ollama version is 0.5.1" }) });
  const install = await stopped.installation();
  assert.equal(install.installed, true);
  assert.match(install.start, /brew services start ollama/);
  assert.match(OLLAMA_SETUP.win32.install, /winget/);
  const remote = new OllamaService({ env: { OLLAMA_HOST: "http://gpu.example.net:11434" }, run: async () => { throw new Error("must not be called"); } });
  assert.equal((await remote.installation()).local, false);
});

test("key refused: auth reason", async (t) => {
  const fake = await startFakeOllama({ key: "bonne" });
  t.after(fake.close);
  const ollama = new OllamaService({ env: { OLLAMA_HOST: fake.url } });
  const status = await ollama.status();
  assert.equal(status.reachable, false);
  assert.equal(status.reason, "auth");
});

test("Ollama view: CPU mode without a card, command prefix, install if unreachable", async (t) => {
  const express = (await import("express")).default;
  const { engineAdminRoutes } = await import("../apps/server/engine-admin-routes.js");
  const ollama = new OllamaService({ env: { OLLAMA_HOST: "http://127.0.0.1:9" }, platform: "linux", gpuDetector: async () => ({ kind: "intel", name: null, vramGb: null, unified: false }), run: async () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); } });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "admin" }; next(); });
  app.use("/api/admin", engineAdminRoutes({ profiles: { isAdmin: () => true }, audit: { record: () => {} }, enablement: new EngineEnablement({ detected: () => false }), ollama, detected: () => false, totalMemory: () => 16 * 1024 ** 3 }));
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  t.after(() => server.close());
  const view = await (await fetch(`http://127.0.0.1:${server.address().port}/api/admin/ollama?refresh=1`)).json();
  assert.equal(view.status.reachable, false);
  assert.equal(view.mode, "cpu");
  assert.equal(view.ramGb, 16);
  assert.equal(view.gpu.kind, "intel");
  assert.equal(view.installation.installed, false);
  assert.equal(view.pullPrefix, "OLLAMA_HOST=http://127.0.0.1:9 ollama pull");
  assert.ok(view.suggestions.filter((model) => model.fits).every((model) => model.vram <= 8));
});

test("the access key stays with its host", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = new OllamaService({ file: path.join(dir, "ollama.json"), env: {} });
  assert.equal((await service.configure({ baseUrl: "https://orch.example/ollama", apiKey: "k-orch" })).hasKey, true);
  assert.equal((await service.configure({ baseUrl: "https://orch.example/other" })).hasKey, true);
  assert.equal((await service.configure({ baseUrl: "https://elsewhere.example" })).hasKey, false);
  assert.equal((await service.configure({ baseUrl: "https://third.example", apiKey: "k-third" })).hasKey, true);
  assert.equal((await service.configure({ baseUrl: null })).hasKey, false);
});
