// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseOpenWebUiExport, scanLocalToolConfigs } from "../apps/server/tool-import.js";

test("scanLocalToolConfigs detects T3 Code, Paseo, Claude Code and Codex projects", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tool-import-"));
  const repoA = path.join(home, "repo-t3");
  const repoB = path.join(home, "repo-paseo");
  const repoC = path.join(home, "repo-codex");
  await fs.mkdir(repoA, { recursive: true });
  await fs.mkdir(repoB, { recursive: true });
  await fs.mkdir(repoC, { recursive: true });

  await fs.mkdir(path.join(home, ".t3"), { recursive: true });
  await fs.writeFile(path.join(home, ".t3", "projects.json"), JSON.stringify([{ name: "T3 App", cwd: repoA }]));

  await fs.mkdir(path.join(home, ".paseo"), { recursive: true });
  await fs.writeFile(path.join(home, ".paseo", "config.json"), JSON.stringify({ workspaces: [{ path: repoB }] }));

  await fs.writeFile(path.join(home, ".claude.json"), JSON.stringify({ projects: { [repoA]: { mcpServers: { context7: {} } } } }));
  await fs.mkdir(path.join(home, ".codex"), { recursive: true });
  await fs.writeFile(path.join(home, ".codex", "config.toml"), `[projects."${repoC}"]\ntrust_level = "trusted"\n`);

  const scanned = await scanLocalToolConfigs({ homeDir: home, existingProjects: [{ cwd: repoB }] });
  assert.deepEqual(scanned.sources.sort(), ["Claude Code", "Codex", "Paseo", "T3 Code"]);
  assert.equal(scanned.projects.length, 2);
  const t3 = scanned.projects.find((p) => p.path === repoA);
  assert.ok(t3);
  assert.deepEqual(t3.sources.sort(), ["Claude Code", "T3 Code"]);
  assert.deepEqual(t3.mcpServers, ["context7"]);
  assert.ok(scanned.projects.some((p) => p.path === repoC));

  await fs.rm(home, { recursive: true, force: true });
});

test("parseOpenWebUiExport extracts endpoints, prompts and archived chats", () => {
  const parsed = parseOpenWebUiExport([
    { command: "/review", title: "Revue strict", content: "Vérifie chaque diff." },
    { OPENAI_API_BASE_URL: "http://127.0.0.1:11434/v1" },
    { title: "Migration SQL", chat: { messages: [{ role: "user", content: "Plan ?" }, { role: "assistant", content: "OK." }] } },
  ]);
  assert.equal(parsed.providers.length, 1);
  assert.equal(parsed.providers[0].baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(parsed.notes.length, 2);
  assert.equal(parsed.notes[0].kind, "prompt");
  assert.equal(parsed.notes[1].kind, "chat");
});
