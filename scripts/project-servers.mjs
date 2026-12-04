// SPDX-License-Identifier: AGPL-3.0-only
// Usage: project-servers.mjs <project-folder|alias> [status|stop] [--stop-unit unit.service]
// Aliases live in .data/project-servers.json: { "alias": { "dir": "folder", "stopUnit": "unit.service" } }.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { projectServers, stopProjectServers } from "../apps/server/project-servers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.NOYAU_DATA_DIR || path.resolve(here, "../.data");
const workspace = process.env.NOYAU_WORKSPACE_ROOT || path.resolve(here, "../..");
const args = process.argv.slice(2);
const unitFlag = args.indexOf("--stop-unit");
let stopUnit = unitFlag >= 0 ? args.splice(unitFlag, 2)[1] : null;
const [project, action = "status"] = args;
if (!project || !/^[\w.-]+$/.test(project) || !["status", "stop"].includes(action)) throw new Error("Usage: project-servers.mjs <project-folder> [status|stop] [--stop-unit unit.service]");
const aliases = await fs.readFile(path.join(dataDir, "project-servers.json"), "utf8").then(JSON.parse).catch(() => ({}));
const alias = aliases[project] || {};
stopUnit ||= alias.stopUnit || null;
const root = path.resolve(workspace, alias.dir || project);
if (path.dirname(root) !== path.resolve(workspace)) throw new Error("Invalid project directory.");
if (stopUnit && action === "stop") {
  if (!/^[\w@.-]+\.service$/.test(stopUnit)) throw new Error("Invalid systemd unit.");
  await promisify(execFile)("systemctl", ["--user", "stop", stopUnit], { timeout: 20000 });
}
const result = await (action === "stop" ? stopProjectServers(root) : projectServers(root));
console.log(JSON.stringify({ action, ...result }, null, 2));
