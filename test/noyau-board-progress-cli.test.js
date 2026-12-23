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
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "founder", name: "Founder" }; next(); });
  app.use(projectTrackingRoutes({
    requireProject: (request) => request.params.id,
    trackingService,
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const env = { ...process.env, NOYAU_DATA_DIR: dataDir, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_SESSION_ID: "noyau-claude-s1" };
  delete env.NOYAU_AGENT_TOKEN; delete env.NOYAU_SANDBOX; delete env.NOYAU_AGENT_ISOLATED;
  const cli = async (...args) => (await run(process.execPath, [script, ...args], { cwd, env })).stdout.trim();
  const fails = (...args) => run(process.execPath, [script, ...args], { cwd, env }).then(() => assert.fail("expected the command to fail"), (error) => error.stderr.trim());
  const close = async () => { await new Promise((resolve) => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); };
  return { cli, fails, cwd, trackingService, close };
}

test("noyau-board progress: set, show as text and JSON, proof required for done, remove", async () => {
  const { cli, fails, trackingService, close } = await fixture();
  try {
    assert.match(await cli("progress", "csv", "set", "Export", "rows", "--status", "doing"), /^Added #[0-9a-f]{6} \[inProgress\] Export rows · 0\/1 done$/);
    await cli("set", "csv", "--title", "CSV export");
    assert.match(await fails("progress", "csv", "set", "Export rows", "--status", "done"), /needs a proof/);
    assert.match(await cli("progress", "csv", "set", "Export rows", "--status", "done", "--test", "test/export.test.js", "--commit", "abc1234"), /^Updated .* \[done\] Export rows · 1\/1 done$/);
    await cli("progress", "csv", "set", "Import", "--status", "blocked", "--note", "waiting for the format");

    const text = await cli("progress", "csv");
    assert.match(text, /### CSV export \(mission csv\) · 1\/2 done/);
    assert.match(text, /\[done\] Export rows .* test test\/export\.test\.js, commit abc1234/);
    assert.match(text, /\[blocked\] Import .* waiting for the format/);

    const json = JSON.parse(await cli("progress", "--json", "csv"));
    assert.equal(json.board, "csv");
    assert.deepEqual(json.progress, { planned: 0, inProgress: 0, review: 0, done: 1, blocked: 1, total: 2 });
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

test("noyau-board kpi and report publish to the Reports tab", async () => {
  const { cli, fails, cwd, trackingService, close } = await fixture();
  try {
    await cli("kpi", "audience", "Visits", "1200", "--note", "7 days");
    const [kpi] = JSON.parse(await cli("kpi", "audience", "Visits", "1300"));
    assert.equal(kpi.previous, "1200");
    await fs.writeFile(path.join(cwd, "november.html"), "<h1>November</h1>");
    const report = JSON.parse(await cli("report", "audience", "November", "--file", "november.html", "--date", "2026-11-30"));
    assert.match(report.file, /-november\.html$/);
    const { boards: [board] } = await trackingService.reports("p1");
    assert.equal(board.agentId, "noyau-agent-a1");
    assert.equal(board.reports[0].date, "2026-11-30");
    await cli("report-rm", "audience", report.report);
    assert.deepEqual(JSON.parse(await cli("kpi", "audience", "Visits", "--remove")), []);
    assert.match(await fails("report", "audience", "Empty"), /Provide --url/);
  } finally {
    await close();
  }
});

test("help lists only the commands that remain; the planning ones are refused", async () => {
  const { cli, fails, close } = await fixture();
  try {
    const help = await cli("help");
    for (const command of ["list", "show", "set", "progress", "kpi", "report", "report-rm"]) assert.match(help, new RegExp(`^  ${command} `, "m"));
    for (const command of ["add", "edit", "move", "done", "ask", "rm", "spec", "delete-board"]) {
      assert.doesNotMatch(help, new RegExp(`^  ${command} `, "m"));
      assert.match(await fails(command, "csv", "x"), new RegExp(`Unknown command: ${command}`));
    }
  } finally {
    await close();
  }
});
