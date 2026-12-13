// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AiWorkers } from "./ai-workers.js";

const until = async (check) => { for (let i = 0; i < 200; i += 1) { if (await check()) return; await new Promise((resolve) => { setTimeout(resolve, 5); }); } throw new Error("timeout"); };
const png = Buffer.from("fake-png").toString("base64");

// Fake HTTP worker: asynchronous, one response per call, offline on demand.
function fakeWorker({ capabilities = ["image.upscale"], token = "t0k" } = {}) {
  const fake = { online: true, runs: [], polls: 0, finish: false, seenAuth: [] };
  fake.fetch = async (url, options = {}) => {
    fake.seenAuth.push(options.headers?.authorization);
    if (!fake.online) throw new TypeError("fetch failed");
    if (options.headers?.authorization !== `Bearer ${token}`) return new Response(JSON.stringify({ error: "Jeton invalide." }), { status: 401 });
    const { pathname } = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (pathname === "/health") return json({ capabilities, busy: false });
    if (pathname === "/run") { fake.runs.push(JSON.parse(options.body)); return json({ job_id: `r${fake.runs.length}` }, 202); }
    if (pathname.startsWith("/jobs/")) { fake.polls += 1; return json(fake.finish ? { status: "done", outputs: [{ name: "up.png", base64: png }] } : { status: "running" }); }
    return json({ error: "?" }, 404);
  };
  return fake;
}

const make = async (fake, extra = {}) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-workers-"));
  const workers = new AiWorkers({ dataDir, fetchImpl: fake.fetch, pollMs: 1, agyBin: path.join(dataDir, "no-agy"), ...extra });
  await workers.init();
  return { dataDir, workers };
};

test("a job runs on the HTTP worker, outputs are kept and the token is never listed", async () => {
  const fake = fakeWorker();
  const { dataDir, workers } = await make(fake);
  const saved = await workers.saveWorker({ name: "RTX", url: "http://gpu.local:8790", token: "t0k" });
  assert.equal(saved.hasToken, true);
  assert.ok(!JSON.stringify(await workers.listWorkers()).includes("t0k"));
  await workers.checkWorker(saved.id);
  const job = await workers.submit({ capability: "image.upscale", params: { scale: "4" }, inputs: [{ name: "../p.png", base64: png }], profileId: "alex", agent: "Nimbus" });
  await until(() => fake.runs.length === 1);
  assert.equal(fake.runs[0].inputs[0].name, "p.png");
  assert.equal(fake.runs[0].params.scale, "4");
  assert.equal((await workers.getJob(job.id)).status, "running");
  fake.finish = true;
  await until(async () => (await workers.getJob(job.id)).status === "done");
  assert.equal((await workers.output(job.id, "up.png", "alex")).toString(), "fake-png");
  await assert.rejects(workers.getJob(job.id, "autre"), (error) => error.statusCode === 404);
  assert.ok(!(await fs.readFile(path.join(dataDir, "ai", "workers.json"), "utf8")).includes("t0k"));
  workers.stop();
});

test("one job at a time per worker, by priority", async () => {
  const fake = fakeWorker();
  const { workers } = await make(fake);
  const { id } = await workers.saveWorker({ name: "RTX", url: "http://gpu.local:8790", token: "t0k" });
  await workers.checkWorker(id);
  const first = await workers.submit({ capability: "image.upscale", profileId: "p" });
  const low = await workers.submit({ capability: "image.upscale", priority: "low", profileId: "p" });
  const high = await workers.submit({ capability: "image.upscale", priority: "high", profileId: "p" });
  await until(() => fake.runs.length === 1);
  assert.equal((await workers.getJob(low.id)).status, "queued");
  assert.equal(workers.publicJob(await workers.getJob(high.id)).position, 1);
  fake.finish = true;
  await until(async () => (await workers.getJob(low.id)).status === "done");
  const order = [first, high, low].map((job) => Date.parse(workers.jobs.get(job.id).startedAt));
  assert.ok(order[0] <= order[1] && order[1] <= order[2]);
  workers.stop();
});

test("unknown capability is refused; an offline worker leaves the job waiting; the token is checked", async () => {
  const fake = fakeWorker();
  const { workers } = await make(fake);
  await assert.rejects(workers.submit({ capability: "image.upscale", profileId: "p" }), (error) => error.statusCode === 422);
  const { id } = await workers.saveWorker({ name: "RTX", url: "http://gpu.local:8790", token: "faux", capabilities: ["image.upscale"] });
  assert.equal((await workers.checkWorker(id)).error, "Token rejected by worker.");
  fake.online = false;
  const job = await workers.submit({ capability: "image.upscale", profileId: "p" });
  assert.equal((await workers.getJob(job.id)).status, "queued");
  assert.match(workers.jobs.get(job.id).waiting, /en ligne/);
  await workers.cancel(job.id, "p");
  assert.equal((await workers.getJob(job.id)).status, "canceled");
  workers.stop();
});

test("agy is the fallback only when better workers are offline", async () => {
  const fake = fakeWorker({ capabilities: ["image.generate"] });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-agy-"));
  const agyBin = path.join(dataDir, "agy");
  await fs.writeFile(agyBin, "");
  const spawned = [];
  // Fake agy: writes output.png in its working folder.
  const spawnImpl = (bin, argv, options) => {
    spawned.push(argv);
    const handlers = {};
    const child = { stdout: { on() {} }, stderr: { on() {} }, kill() {}, on(event, handler) { handlers[event] = handler; } };
    void fs.writeFile(path.join(options.cwd, "output.png"), "agy-png").then(() => handlers.exit?.(0));
    return child;
  };
  const workers = new AiWorkers({ dataDir, fetchImpl: fake.fetch, pollMs: 1, agyBin, spawnImpl });
  await workers.init();
  const { id } = await workers.saveWorker({ name: "RTX", url: "http://gpu.local:8790", token: "t0k" });
  await workers.checkWorker(id);
  await workers.checkWorker("agy");
  const onGpu = await workers.submit({ capability: "image.generate", params: { prompt: "chat" }, profileId: "p" });
  await until(() => fake.runs.length === 1);
  assert.equal(workers.jobs.get(onGpu.id).worker, id);
  fake.online = false;
  await workers.checkWorker(id);
  const fallback = await workers.submit({ capability: "image.generate", params: { prompt: "chat roux" }, profileId: "p" });
  await until(async () => (await workers.getJob(fallback.id)).status === "done");
  assert.equal(workers.jobs.get(fallback.id).worker, "agy");
  assert.ok(spawned.some((argv) => /chat roux/.test(argv[1])));
  assert.equal((await workers.output(fallback.id, "output.png")).toString(), "agy-png");
  await assert.rejects(workers.submit({ capability: "image.generate", noFallback: true, worker: "agy", profileId: "p" }), (error) => error.statusCode === 422);
  workers.stop();
});

test("jobs saved without an owner belong to the primary account only", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-workers-"));
  try {
    const workers = new AiWorkers({ dataDir, defaultProfileId: () => "alex", agyBin: path.join(dataDir, "no-agy") });
    await workers.init();
    workers.jobs.set("old", { id: "old", profileId: null, status: "done", createdAt: "2026-01-01T00:00:00Z", outputs: [], params: {} });
    assert.equal((await workers.listJobs("sam")).length, 0);
    await assert.rejects(workers.getJob("old", "sam"), (error) => error.statusCode === 404);
    assert.equal((await workers.listJobs("alex")).length, 1);
    workers.stop?.();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("the token of a worker stays with its host", async (t) => {
  const { dataDir, workers } = await make(fakeWorker(), { spawnImpl: () => Object.assign(new EventEmitter(), { kill() {} }) });
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { id } = await workers.saveWorker({ name: "RTX", url: "http://gpu.local:8790", token: "t0k" });
  assert.equal((await workers.saveWorker({ id, name: "RTX 2", url: "http://gpu.local:8790/" })).hasToken, true);
  assert.equal((await workers.saveWorker({ id, name: "RTX", url: "http://other.local:8790" })).hasToken, false);
  assert.equal((await workers.saveWorker({ id, name: "RTX", ssh: { host: "noyau@10.0.0.5" }, token: "t1k" })).hasToken, true);
  assert.equal((await workers.saveWorker({ id, name: "RTX", ssh: { host: "noyau@10.0.0.5", key: "~/.ssh/gpu" } })).hasToken, true);
  assert.equal((await workers.saveWorker({ id, name: "RTX", ssh: { host: "noyau@10.0.0.6" } })).hasToken, false);
});
