// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OllamaService, DEFAULT_OLLAMA_URL, normalizeBaseUrl, validModelName } from "../apps/server/ollama.js";
import { EngineEnablement } from "../apps/server/engine-enablement.js";
import { startFakeOllama } from "../e2e/fake-ollama.mjs";

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-ollama-"));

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
