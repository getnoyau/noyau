// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService, automationSecretKey } from "./automations.js";

async function setup({ start = Date.parse("2026-11-26T09:00:00Z") } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-automations-"));
  const file = path.join(dir, "automations.json");
  let clock = start;
  const calls = [];
  const gone = new Set();
  let counter = 0;
  const threads = {
    start: async (profileId, options) => { counter += 1; calls.push({ op: "start", profileId, ...options }); return { thread: { id: `t${counter}`, name: options.name } }; },
    send: async (profileId, id, options) => {
      calls.push({ op: "send", profileId, id, ...options });
      if (gone.has(id)) throw Object.assign(new Error("Agent introuvable"), { statusCode: 404 });
      return { thread: { id, name: "bound" } };
    },
    stop: async (profileId, id) => { calls.push({ op: "stop", profileId, id }); return { stopped: true }; },
  };
  const scheduled = [];
  const timers = { setTimeout: (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; }, clearTimeout: () => {} };
  const make = async () => {
    const service = new AutomationService({ file, threads, secretKey: automationSecretKey("master-token"), now: () => clock, timers, log: { warn() {} } });
    await service.load();
    return service;
  };
  const service = await make();
  return { service, make, file, calls, gone, scheduled, advance: (ms) => { clock += ms; }, now: () => clock };
}

const sign = (secret, body) => `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
const pathOf = (task) => task.webhook.path.split("/").at(-1);

test("cron task runs when due, rebinds nothing in new-thread mode and skips missed runs", async () => {
  const env = await setup();
  const { task } = await env.service.create("alex", { name: "Revue", prompt: "Relis les PR", trigger: { type: "cron", cron: "*/15 * * * *" }, destination: { mode: "new", project: "Noyau" } });
  assert.ok(task.nextRunAt > env.now());
  env.advance(task.nextRunAt - env.now());
  await env.service.tick();
  assert.deepEqual(env.calls.map((call) => [call.op, call.prompt, call.project, call.yolo, call.callerName]), [["start", "Relis les PR", "Noyau", false, "Automatisation · Revue"]]);
  const after = env.service.list("alex")[0];
  assert.equal(after.lastRun.status, "ok");
  assert.equal(after.nextRunAt, task.nextRunAt + 15 * 60_000);
  env.advance(3 * 3_600_000);
  await env.service.tick();
  assert.equal(env.calls.length, 1);
  assert.equal(env.service.list("alex")[0].lastRun.status, "skipped");
});

test("signed webhook: secret shown once, stored sealed, 401 on bad signature, filters, dedup, rotation", async () => {
  const env = await setup();
  const created = await env.service.create("alex", {
    name: "PR", prompt: "Revois la PR {{body.pull_request.title}}", trigger: { type: "webhook" }, destination: { supervised: false },
    webhook: { signature: { required: true }, filters: [{ path: "headers.x-github-event", op: "equals", value: "pull_request" }], dedupKey: "{{headers.x-github-delivery}}" },
  });
  assert.ok(created.secret && created.secret.length >= 32);
  const disk = await fs.readFile(env.file, "utf8");
  assert.ok(!disk.includes(created.secret) && !disk.includes(pathOf(created.task)), "neither the secret nor the URL is on disk in clear");
  assert.equal(JSON.stringify(env.service.list("alex")).includes(created.secret), false);

  const id = pathOf(created.task);
  const body = Buffer.from(JSON.stringify({ pull_request: { title: "Fix /login" } }));
  const headers = (extra = {}) => ({ "content-type": "application/json", "x-github-event": "pull_request", "x-github-delivery": "d1", "x-hub-signature-256": sign(created.secret, body), ...extra });

  assert.equal((await env.service.receive("inconnu", { headers: headers(), rawBody: body })).code, 404);
  assert.equal((await env.service.receive(id, { headers: headers({ "x-hub-signature-256": "sha256=00" }), rawBody: body })).code, 401);
  assert.equal((await env.service.receive(id, { headers: headers({ "x-github-event": "push" }), rawBody: body })).body.status, "filtered");
  const accepted = await env.service.receive(id, { headers: headers(), rawBody: body });
  assert.deepEqual([accepted.code, accepted.body.status], [202, "accepted"]);
  assert.match(env.calls[0].prompt, /<webhook-data source="body.pull_request.title">Fix \/​login<\/webhook-data>/);
  assert.equal(env.calls[0].yolo, true);
  assert.equal((await env.service.receive(id, { headers: headers(), rawBody: body })).body.status, "duplicate");

  const deliveries = env.service.deliveries("alex", created.task.id);
  assert.deepEqual(deliveries.map((entry) => entry.status), ["duplicate", "accepted", "filtered", "rejected"]);
  assert.ok(deliveries.every((entry) => !("x-hub-signature-256" in entry.headers)));

  const rotated = await env.service.rotate("alex", created.task.id, { signature: true });
  assert.equal((await env.service.receive(id, { headers: headers({ "x-github-delivery": "d2" }), rawBody: body })).code, 404);
  const fresh = Buffer.from("{}");
  assert.equal((await env.service.receive(pathOf(rotated.task), { headers: { "x-github-event": "pull_request", "x-hub-signature-256": sign(rotated.secret, fresh) }, rawBody: fresh })).code, 202);

  const reloaded = await env.make();
  assert.equal((await reloaded.receive(pathOf(rotated.task), { headers: { "x-github-event": "pull_request", "x-hub-signature-256": sign(created.secret, fresh) }, rawBody: fresh })).code, 401);
});

test("profiles only see and manage their own automations; preview runs nothing", async () => {
  const env = await setup();
  const { task } = await env.service.create("alex", { name: "A", prompt: "x", trigger: { type: "cron", cron: "0 9 * * 1-5" } });
  assert.equal(env.service.list("autre").length, 0);
  await assert.rejects(env.service.remove("autre", task.id), /Automation not found/);
  await assert.rejects(env.service.create("alex", { name: "B", prompt: "x", trigger: { type: "cron", cron: "0 25 * * *" } }), /Invalid cron expression/);
  await assert.rejects(env.service.create("alex", { name: "B", prompt: "x", trigger: { type: "every", everyMinutes: 1 } }), /Intervalle/);
  const preview = env.service.preview({ trigger: { type: "cron", cron: "0 9 * * 1-5" } });
  assert.equal(preview.nextRuns.length, 3);
  const hook = env.service.preview({ trigger: { type: "webhook" }, prompt: "PR {{body.n}}", webhook: { filters: [{ path: "body.n", op: "exists" }], dedupKey: "{{body.n}}" }, sample: { body: { n: 7 } } });
  assert.deepEqual([hook.filters[0].matches, hook.dedupKey], [true, "7"]);
  assert.match(hook.prompt, />7</);
  assert.equal(env.calls.length, 0);
  await env.service.removeProfile("alex");
  assert.equal(env.service.list("alex").length, 0);
});
