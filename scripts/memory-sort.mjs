#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// One-time sort of the old agent notes of one profile: a verified backup, then a model proposes a short list of project facts.
// The notes themselves are never changed, and nothing becomes a fact before a person accepts it in Noyau.
// Usage: node scripts/memory-sort.mjs backup  [--data <.data folder>]
//        node scripts/memory-sort.mjs check   --backup <folder>
//        node scripts/memory-sort.mjs propose --backup <folder> --profile <id> [--model <id>]
//        node scripts/memory-sort.mjs publish --backup <folder> [--data <.data folder>]
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redactMemory } from "../apps/server/agent-memory.js";
import { readJsonFile, writeJsonAtomic } from "../apps/server/json-file.js";
import { FactProposals } from "../apps/server/memory/fact-proposals.js";
import { batchNotes, gatherNotes, mergePrompt, readPrompt, readReply, toProposals } from "../apps/server/memory/note-sort.js";
import { TaskReviewerRunner } from "../apps/server/task-reviewer-runner.js";

const option = (name, fallback = null) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(option("data", process.env.NOYAU_DATA_DIR || path.join(root, ".data")));
const say = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
const FOLDERS = ["agent-memory", "project-memory"];

async function filesIn(folder, base = folder) {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
  const nested = await Promise.all(entries.map((entry) => { const file = path.join(folder, entry.name); return entry.isDirectory() ? filesIn(file, base) : entry.isFile() ? [path.relative(base, file)] : []; }));
  return nested.flat().sort();
}
const digest = async (file) => crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex");

async function check(folder) {
  const { files } = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8"));
  const wrong = [];
  for (const [file, expected] of Object.entries(files)) if (await digest(path.join(folder, file)).catch(() => null) !== expected) wrong.push(file);
  if (wrong.length) throw new Error(`Backup damaged: ${wrong.length} of ${Object.keys(files).length} files differ.`);
  return Object.keys(files).length;
}

async function backup() {
  const folder = path.join(dataDir, "backups", `memory-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const files = {};
  for (const name of FOLDERS) {
    // A file written meanwhile by the server is replaced atomically: the copy holds the old or the new one, never half.
    for (const file of await filesIn(path.join(dataDir, name))) {
      const relative = path.join(name, file);
      const target = path.join(folder, relative);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      try { await fs.copyFile(path.join(dataDir, relative), target); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
      files[relative] = await digest(target);
    }
  }
  await writeJsonAtomic(path.join(folder, "manifest.json"), { at: new Date().toISOString(), files });
  return { backup: folder, files: await check(folder) };
}

async function propose(folder) {
  await check(folder);
  const profileId = option("profile");
  if (!profileId) throw new Error("--profile is required: the notes of one person are never sorted for another.");
  const model = option("model", "claude-opus-5-6");
  const runner = new TaskReviewerRunner({ timeoutMs: 15 * 60_000 });
  const sessions = await readJsonFile(path.join(dataDir, "sessions.json"), {});
  const projects = await readJsonFile(path.join(dataDir, "projects.json"), {});
  const states = [];
  for (const file of (await filesIn(path.join(folder, "agent-memory"))).filter((name) => path.basename(name) === "memory.json")) {
    const state = JSON.parse(await fs.readFile(path.join(folder, "agent-memory", file), "utf8"));
    if (state.scope?.profileId === profileId && state.scope?.projectId) states.push({ ...state, agent: sessions[state.agentId]?.name || state.agentId });
  }
  const ask = async (prompt) => {
    for (let attempt = 1; ; attempt += 1) {
      try { return readReply(await runner.run({ engine: "claude", model, prompt })); } catch (error) { if (attempt === 3) throw error; }
    }
  };
  const result = { profileId, model, at: new Date().toISOString(), projects: {} };
  await Promise.all(Object.entries(Object.groupBy(states, (state) => state.scope.projectId)).map(async ([projectId, group]) => {
    const rootPath = Object.values(projects).find((project) => project?.id === projectId)?.rootPath || projects[projectId]?.rootPath;
    const rules = rootPath ? (await Promise.all(["AGENTS.md", "CLAUDE.md"].map((name) => fs.readFile(path.join(rootPath, name), "utf8").catch(() => "")))).join("\n") : "";
    const notes = gatherNotes(group, redactMemory);
    const batches = batchNotes(notes);
    const found = (await Promise.all(batches.map((batch) => ask(readPrompt(batch))))).flat();
    const kept = found.length ? await ask(mergePrompt(found, redactMemory(rules))) : [];
    const items = toProposals(kept, notes, { projectId, profileId, redact: redactMemory });
    result.projects[projectId] = { notes: notes.length, characters: notes.reduce((sum, note) => sum + note.text.length, 0), batches: batches.length, candidates: found.length, items };
  }));
  await writeJsonAtomic(path.join(folder, "proposals.json"), result);
  return Object.fromEntries(Object.entries(result.projects).map(([id, { items, ...figures }]) => [id, { ...figures, proposed: items.length }]));
}

async function publish(folder) {
  const { projects } = JSON.parse(await fs.readFile(path.join(folder, "proposals.json"), "utf8"));
  const store = new FactProposals({ root: path.join(dataDir, "project-memory"), facts: null });
  const added = {};
  for (const [projectId, { items }] of Object.entries(projects)) added[projectId] = (await store.add(projectId, items)).added;
  return added;
}

const folder = option("backup") && path.resolve(option("backup"));
const commands = { backup, check: async () => ({ files: await check(folder) }), propose: () => propose(folder), publish: () => publish(folder) };
const command = commands[process.argv[2]];
if (!command || (process.argv[2] !== "backup" && !folder)) {
  process.stderr.write("Usage: memory-sort.mjs backup | check | propose | publish   (--backup <folder> for the last three)\n");
  process.exit(2);
}
say(await command());
