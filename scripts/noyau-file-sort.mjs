#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Sorting of Noyau shared files: scan, justified move to trash (restorable for 30 days), final report.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
// Noyau runs locally with a self-signed certificate: Node's TLS warning would only pollute the output.
process.emitWarning = () => {};
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));

const USAGE = `Usage: node scripts/noyau-file-sort.mjs <command> --project <id|name>

  scan                                              List files, SHA-256 hashes, duplicates, and founder/protected files (< 48 h)
  trash <name> --reason R [--duplicate-of <kept>]   Move a file to trash (recoverable for 30 days)
  keep <name> --reason R                             Keep a file when in doubt (included in the report)
  finish [--summary S]                              Finish sorting and stop the sorting agent
  status                                            Show sorting and trash status`;

function parse(argv) {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith("--")) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) options[arg.slice(2)] = true;
      else { options[arg.slice(2)] = next; index += 1; }
    } else positional.push(arg);
  }
  return { positional, options };
}

const print = (data) => process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, 2)}\n`);

try {
  const { positional, options } = parse(process.argv.slice(2));
  const command = (positional[0] || "help").toLowerCase();
  if (["help", "-h", "--help"].includes(command) || options.help) {
    print(USAGE);
    process.exit(0);
  }
  // Agent-specific token (tied to its account): it only sorts the projects where its account can write.
  const { token, projects: projectsRaw } = await agentContext({ dataDir, projects: true });
  const all = Object.entries(projectsRaw).filter(([, project]) => project?.name);
  const needle = String(options.project || process.env.NOYAU_PROJECT_ID || "").toLowerCase();
  const found = all.find(([id]) => id.toLowerCase() === needle) || all.find(([, project]) => project.name.toLowerCase() === needle);
  if (!found) throw new Error(`--project is required (${all.map(([id, project]) => `${project.name}=${id}`).join(", ")})`);
  const [projectId, project] = found;

  const api = async (pathname, body) => {
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/projects/${encodeURIComponent(projectId)}/files/sort${pathname}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: token ? `Bearer ${token}` : "", "content-type": "application/json", ...(project.profileId ? { "x-noyau-profile": project.profileId } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  };
  const name = positional.slice(1).join(" ");

  if (command === "scan") print((await api("/scan")).files);
  else if (command === "status") print(await api(""));
  else if (command === "trash") {
    if (!name || !options.reason) throw new Error(`A name and --reason are required.\n\n${USAGE}`);
    const item = await api("/trash", { name, reason: String(options.reason), duplicateOf: typeof options["duplicate-of"] === "string" ? options["duplicate-of"] : null });
    print({ trashed: item.name, id: item.id, size: item.size });
  } else if (command === "keep") {
    if (!name || !options.reason) throw new Error(`A name and --reason are required.\n\n${USAGE}`);
    print(await api("/keep", { name, reason: String(options.reason) }));
  } else if (command === "finish") print(await api("/finish", { summary: typeof options.summary === "string" ? options.summary : "" }));
  else throw new Error(`Commande inconnue : ${command}\n\n${USAGE}`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
