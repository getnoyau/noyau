// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AiWorkers } from "./ai-workers.js";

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
