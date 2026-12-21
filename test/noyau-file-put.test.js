// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { readFileDeliveries } from "../apps/server/file-deliveries.js";

const script = path.resolve(import.meta.dirname, "..", "scripts", "noyau-file.mjs");

test("two agents delivering the same file name both keep their file", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-put-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, "data");
  await fs.mkdir(dataDir);
  await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify({ "p-atlas": { name: "Atlas" } }));
  await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify({ s1: { agentId: "agent-1", projectId: "p-atlas" }, s2: { agentId: "agent-2", projectId: "p-atlas" } }));
  const source = path.join(dir, "report.md");
  const put = async (sessionId, text) => {
    await fs.writeFile(source, text);
    const env = { PATH: process.env.PATH, NOYAU_DATA_DIR: dataDir, NOYAU_SESSION_ID: sessionId };
    const { stdout } = await promisify(execFile)(process.execPath, [script, "put", source, "--folder=Reports"], { env, cwd: dir });
    return JSON.parse(stdout);
  };
  assert.equal((await put("s1", "first")).filename, "report.md");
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
});
