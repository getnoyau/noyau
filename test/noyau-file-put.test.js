// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { readFileDeliveries } from "../apps/server/file-deliveries.js";

const script = path.resolve(import.meta.dirname, "..", "scripts", "noyau-file.mjs");

test("an agent updates its own file, but does not replace the one another agent delivered", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-put-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, "data");
  await fs.mkdir(dataDir);
  await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify({ "p-atlas": { name: "Atlas" } }));
  await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify({ s1: { agentId: "agent-1", projectId: "p-atlas" }, s2: { agentId: "agent-2", projectId: "p-atlas" } }));
  const source = path.join(dir, "report.md");
  const put = async (sessionId, text, ...options) => {
    await fs.writeFile(source, text);
    const env = { PATH: process.env.PATH, NOYAU_DATA_DIR: dataDir, ...(sessionId ? { NOYAU_SESSION_ID: sessionId } : {}) };
    const { stdout } = await promisify(execFile)(process.execPath, [script, "put", source, "--folder=Reports", ...options], { env, cwd: dir });
    return JSON.parse(stdout);
  };
  assert.equal((await put("s1", "draft")).filename, "report.md");
  const updated = await put("s1", "first");
  assert.equal(updated.filename, "report.md");
  assert.equal(updated.note, undefined);
  const second = await put("s2", "second");
  assert.equal(second.filename, "report_1.md");
  assert.match(second.note, /report\.md/);
  const files = path.join(dataDir, "project-files", "p-atlas");
  assert.equal(await fs.readFile(path.join(files, "report.md"), "utf8"), "first");
  assert.equal(await fs.readFile(path.join(files, "report_1.md"), "utf8"), "second");
  assert.equal((await fs.stat(path.join(files, "report_1.md"))).mode & 0o777, 0o600);
  const index = JSON.parse(await fs.readFile(path.join(dataDir, "project-files-folders", "p-atlas.json"), "utf8"));
  assert.deepEqual(index.assign, { "report.md": "Reports", "report_1.md": "Reports" });
  // The put command names report.md: the second agent's reply must not show the first agent's file.
  const extra = [{ projectId: "p-atlas", name: "report.md", at: new Date().toISOString(), fromCommand: true }];
  assert.deepEqual((await readFileDeliveries(dataDir, "agent-2", { extra })).map((entry) => entry.name), ["report_1.md"]);
  // The second agent updates its own renamed file instead of piling up copies.
  assert.equal((await put("s2", "second, updated")).filename, "report_1.md");
  assert.equal(await fs.readFile(path.join(files, "report_1.md"), "utf8"), "second, updated");
  assert.equal(await fs.readFile(path.join(files, "report.md"), "utf8"), "first");
  assert.deepEqual((await fs.readdir(files)).sort(), ["report.md", "report_1.md"]);
  // Asked explicitly, it takes over the other agent's file.
  assert.equal((await put("s2", "taken over", "--replace")).filename, "report.md");
  assert.equal(await fs.readFile(path.join(files, "report.md"), "utf8"), "taken over");
  // Run outside an agent, or on a file nobody recorded: replaced as before.
  assert.equal((await put(null, "by hand")).filename, "report.md");
  await fs.rm(path.join(dataDir, "file-deliveries"), { recursive: true });
  assert.equal((await put("s1", "unrecorded")).filename, "report.md");
  assert.deepEqual((await fs.readdir(files)).sort(), ["report.md", "report_1.md"]);
});

test("sharing another agent's file again unchanged refreshes it, and its author can still update it", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-reshare-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, "data");
  await fs.mkdir(dataDir);
  await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify({ "p-atlas": { name: "Atlas" } }));
  await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify({ s1: { agentId: "agent-1", projectId: "p-atlas" }, s2: { agentId: "agent-2", projectId: "p-atlas" } }));
  const source = path.join(dir, "report.md");
  const put = async (sessionId, text) => {
    await fs.writeFile(source, text);
    const env = { PATH: process.env.PATH, NOYAU_DATA_DIR: dataDir, NOYAU_SESSION_ID: sessionId };
    return JSON.parse((await promisify(execFile)(process.execPath, [script, "put", source], { env, cwd: dir })).stdout);
  };
  const files = path.join(dataDir, "project-files", "p-atlas");
  const target = path.join(files, "report.md");
  await put("s1", "first");
  await fs.utimes(target, new Date(0), new Date(0));
  const shared = await put("s2", "first");
  assert.equal(shared.filename, "report.md");
  assert.equal(shared.note, undefined);
  assert.ok((await fs.stat(target)).mtimeMs > 0, "refreshed");
  assert.deepEqual((await readFileDeliveries(dataDir, "agent-2")).map((entry) => entry.name), ["report.md"], "shown as the second agent's card");
  assert.equal((await put("s1", "newer")).filename, "report.md", "still the author's file");
  assert.deepEqual(await fs.readdir(files), ["report.md"]);
  // Same size, other content: not the same file.
  assert.equal((await put("s2", "older")).filename, "report_1.md");
  assert.equal(await fs.readFile(target, "utf8"), "newer");
});

test("the help says what --replace does, and where it does not apply", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [script, "help"], { env: { PATH: process.env.PATH } });
  assert.match(stdout, /\[--replace\]/);
  assert.match(stdout, /does not apply/);
});

test("through the server API, --replace says it did not apply", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-remote-"));
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const body = request.method === "POST" ? { file: { name: "report_1.md" } }
        : request.url === "/api/projects" ? { projects: [{ id: "p-atlas", name: "Atlas" }] } : { sessions: [] };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.close(); await fs.rm(dir, { recursive: true, force: true }); });
  await fs.writeFile(path.join(dir, "report.md"), "text");
  const env = { PATH: process.env.PATH, NOYAU_DATA_DIR: path.join(dir, "no-data"), NOYAU_AGENT_TOKEN: "nya_test", NOYAU_API_URL: `http://127.0.0.1:${server.address().port}` };
  const put = async (...options) => JSON.parse((await promisify(execFile)(process.execPath, [script, "put", "report.md", "Atlas", ...options], { env, cwd: dir })).stdout);
  assert.match((await put("--replace")).note, /--replace does not apply/);
  assert.equal((await put()).note, undefined);
});
