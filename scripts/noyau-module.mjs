#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Agents fill a module tracker (e.g. the gallery of videos): one item per stable key, manual edits are kept.
import "./agent-cli.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findModule } from "../apps/server/module-lookup.js";
import { agentContext } from "../apps/server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const USAGE = `Usage: node scripts/noyau-module.mjs <command>

  list                                              Modules with their id and project
  items <module>                                    Items of the module tracker
  upsert <module> <key> [--set field=value]... [--video field=file.mp4]
      Creates or updates the item with this key. Fields the user edited by hand are left alone;
      an item the user deleted is not recreated (reported as skipped). <module> is its id, its manifest id (e.g. video-board) or its name.`;

const context = await agentContext({ dataDir, projects: false }).catch(() => ({ token: "", sessions: {} }));
const token = context.token;
// The caller's project: the session this process runs in, else the session whose cwd holds ours.
const session = (context.sessions || {})[process.env.NOYAU_SESSION_ID]
  || Object.values(context.sessions || {}).filter((entry) => entry?.cwd && (process.cwd() === path.resolve(entry.cwd) || process.cwd().startsWith(`${path.resolve(entry.cwd)}${path.sep}`))).sort((a, b) => path.resolve(b.cwd).length - path.resolve(a.cwd).length)[0];
const callerProject = session?.projectId || null;
const base = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
async function api(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, { ...options, headers: { authorization: token ? `Bearer ${token}` : "", ...(options.json ? { "content-type": "application/json" } : {}) }, body: options.json ? JSON.stringify(options.json) : options.body, method: options.method });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
  return payload;
}
async function moduleOf(name) {
  const { modules } = await api("/api/modules");
  const found = findModule(modules, name, { projectId: callerProject, cwd: process.cwd() });
  if (!found?.tracker) throw new Error(`Module '${name}' not found or it has no tracker.`);
  return found;
}
function pairs(args, flag) {
  const out = [];
  args.forEach((arg, index) => { if (arg === flag && args[index + 1]) out.push(args[index + 1]); });
  return out.map((entry) => { const at = entry.indexOf("="); if (at < 1) throw new Error(`Expected field=value after ${flag}.`); return [entry.slice(0, at), entry.slice(at + 1)]; });
}

const [command, ...args] = process.argv.slice(2);
if (command === "list") {
  const { modules } = await api("/api/modules");
  for (const module of modules) console.log(`${module.id}\t${module.name}\t${module.projectId}\t${module.tracker ? "tracker" : "-"}`);
} else if (command === "items") {
  const module = await moduleOf(args[0]);
  console.log(JSON.stringify((await api(`/api/modules/${encodeURIComponent(module.id)}/tracker`)).items, null, 1));
} else if (command === "upsert" && args[0] && args[1]) {
  const module = await moduleOf(args[0]);
  const prefix = `/api/modules/${encodeURIComponent(module.id)}/tracker/items/by-key/${encodeURIComponent(args[1])}`;
  const result = await api(prefix, { method: "PUT", json: Object.fromEntries(pairs(args, "--set")) });
  if (result.skipped) { console.log(`skipped (${result.skipped}): ${args[1]}`); process.exit(0); }
  for (const [field, file] of pairs(args, "--video")) {
    const body = new FormData();
    body.append("video", new Blob([await fs.readFile(path.resolve(file))]), path.basename(file));
    await api(`${prefix}/video/${encodeURIComponent(field)}`, { method: "POST", body });
  }
  console.log(`${result.created ? "created" : "updated"}: ${args[1]}`);
} else {
  console.log(USAGE);
  process.exit(command ? 1 : 0);
}
