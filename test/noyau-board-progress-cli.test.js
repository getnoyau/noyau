// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import express from "express";
import { projectTrackingRoutes } from "../apps/server/routes/project-tracking.js";
import { TrackingService } from "../apps/server/tracking-service.js";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts/noyau-board.mjs");

// The CLI against the real tracking routes and service, on a throwaway HTTP server.
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-board-cli-"));
  const dataDir = path.join(dir, "data");
  const cwd = path.join(dir, "work");
  await fs.mkdir(dataDir);
  await fs.mkdir(cwd);
  await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify({ "noyau-claude-s1": { agentId: "noyau-agent-a1", name: "Builder", cwd, projectId: "p1" } }));
  await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify({ projects: { p1: { name: "Shop" } } }));
  await fs.writeFile(path.join(dataDir, "access-token"), "test-token");
  const trackingService = new TrackingService({ dir: path.join(dir, "tracking") });
  const started = [];
  const sent = [];
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "founder", name: "Founder" }; next(); });
  app.use(projectTrackingRoutes({
    agentCommunication: { resolve: async (id) => ({ id, sessionId: "noyau-claude-s1" }), send: async (id, payload) => { sent.push({ id, ...payload }); } },
    requireProject: (request) => request.params.id,
    root,
    sessionWritable: () => true,
    startFromSpec: async (sessionId, text) => { started.push({ sessionId, text }); },
    trackingService,
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const env = { ...process.env, NOYAU_DATA_DIR: dataDir, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_SESSION_ID: "noyau-claude-s1" };
  delete env.NOYAU_AGENT_TOKEN; delete env.NOYAU_SANDBOX; delete env.NOYAU_AGENT_ISOLATED;
  const cli = async (...args) => (await run(process.execPath, [script, ...args], { cwd, env })).stdout.trim();
  const fails = (...args) => run(process.execPath, [script, ...args], { cwd, env }).then(() => assert.fail("expected the command to fail"), (error) => error.stderr.trim());
  const close = async () => { await new Promise((resolve) => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); };
  return { cli, fails, cwd, trackingService, started, sent, close, base: env.NOYAU_API_URL };
}

test("noyau-board progress: set, show as text and JSON, proof required for done, remove", async () => {
  const { cli, fails, trackingService, close } = await fixture();
  try {
    await cli("set", "csv", "--title", "CSV export");
    assert.match(await cli("progress", "csv", "set", "Export", "rows", "--status", "doing"), /^Added #[0-9a-f]{6} \[inProgress\] Export rows · 0\/1 done$/);
    assert.match(await fails("progress", "csv", "set", "Export rows", "--status", "done"), /needs a proof/);
    assert.match(await cli("progress", "csv", "set", "Export rows", "--status", "done", "--test", "test/export.test.js", "--commit", "abc1234"), /^Updated .* \[done\] Export rows · 1\/1 done$/);
    await cli("progress", "csv", "set", "Import", "--status", "blocked", "--note", "waiting for the format");

    const text = await cli("progress", "csv");
    assert.match(text, /### CSV export \(board csv\) · 1\/2 done/);
    assert.match(text, /\[done\] Export rows .* test test\/export\.test\.js, commit abc1234/);
    assert.match(text, /\[blocked\] Import .* waiting for the format/);

    const json = JSON.parse(await cli("progress", "--json", "csv"));
    assert.equal(json.board, "csv");
    assert.deepEqual(json.progress, { planned: 0, inProgress: 0, done: 1, blocked: 1, total: 2 });
    assert.equal(json.features[0].proof.commit, "abc1234");
    assert.equal(JSON.parse(await cli("progress", "csv", "set", "Import", "--status", "planned", "--json")).feature.status, "planned");

    assert.match(await cli("progress", "csv", "rm", "Import"), /^Removed #[0-9a-f]{6} Import$/);
    assert.match(await fails("progress", "csv", "dance"), /Unknown progress action/);
    // The board belongs to the agent's stable id, not its engine session.
    assert.equal((await trackingService.get("p1", "csv")).agentId, "noyau-agent-a1");
  } finally {
    await close();
  }
});

test("noyau-board spec: submit SPEC.md, founder approves with edits, the agent restarts from it", async () => {
  const { cli, fails, cwd, started, sent, trackingService, close, base } = await fixture();
  const decide = (body) => fetch(`${base}/api/projects/p1/tracking/csv/spec/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  try {
    assert.match(await fails("spec", "csv", "submit"), /Cannot read .*SPEC\.md/);
    assert.match(await cli("spec", "csv"), /No spec on csv yet/);
    await fs.writeFile(path.join(cwd, "SPEC.md"), "# Goal\nCSV export\n\n## Acceptance criteria\n- Exports all rows\n- Opens in a spreadsheet\n");
    assert.match(await cli("spec", "csv", "submit"), /Spec version 1 submitted/);
    assert.equal(JSON.parse(await cli("spec", "csv", "--json")).spec.status, "pending");

    const rejected = await decide({ decision: "reject", note: "Add the date column" });
    assert.equal(rejected.body.spec.status, "rejected");
    assert.equal(rejected.body.notified, true);
    assert.match(sent[0].message, /rejected the spec[\s\S]*Add the date column/);
    assert.equal(started.length, 0);

    await fs.writeFile(path.join(cwd, "SPEC-v2.md"), "# Goal\nCSV export with dates\n\n## Acceptance criteria\n- Exports all rows\n");
    assert.match(await cli("spec", "csv", "submit", "--file", "SPEC-v2.md"), /Spec version 2 submitted/);
    const edited = "# Goal\nCSV export with dates\n\n## Acceptance criteria\n- Exports all rows\n- Dates in ISO format\n";
    const approved = await decide({ decision: "approve", text: edited });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.started, true);
    assert.equal(approved.body.spec.status, "started");
    assert.equal(started[0].sessionId, "noyau-claude-s1");
    assert.match(started[0].text, /edited by the founder[\s\S]*<approved_spec>\n# Goal\nCSV export with dates/);
    assert.deepEqual((await trackingService.get("p1", "csv")).features.map((feature) => feature.title), ["Exports all rows", "Dates in ISO format"]);
    assert.match(await cli("spec", "csv"), /^Spec version 2 · started\n\n# Goal/);
    assert.equal((await decide({ decision: "approve" })).status, 409);
  } finally {
    await close();
  }
});
