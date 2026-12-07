#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
// Gmail, Calendar and Drive for agents, on their owner's Google account only (the agent's own token decides whose).
// Sends, event changes and uploads wait for the owner's approval in Noyau; this script waits with them.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";
import { GOOGLE_TOOL_PARAMS, GOOGLE_TOOLS } from "../packages/shared/google-connectors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.NOYAU_DATA_DIR || path.join(root, ".data");
const apiUrl = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
const APPROVAL_WAIT_MS = 30 * 60_000;
const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

// --key value pairs; numbers and booleans as their own type when the schema says so.
export function parseFlags(tool, argv) {
  const [properties] = GOOGLE_TOOL_PARAMS[tool];
  const args = {};
  const options = { wait: true, file: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--no-wait") { options.wait = false; continue; }
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}. Use --name value.`);
    const key = flag.slice(2);
    const value = argv[index + 1];
    index += 1;
    if (key === "file") { options.file = value; continue; }
    const schema = properties[key];
    if (!schema) throw new Error(`Unknown option --${key} for ${tool}. Options: ${Object.keys(properties).map((name) => `--${name}`).join(" ")}`);
    if (value === undefined) throw new Error(`--${key} needs a value.`);
    args[key] = schema.type === "integer" ? Number.parseInt(value, 10) : schema.type === "boolean" ? value !== "false" : value;
  }
  return { args, options };
}

function usage() {
  const lines = GOOGLE_TOOLS.map((tool) => {
    const [properties, required] = GOOGLE_TOOL_PARAMS[tool.name];
    const flags = Object.keys(properties).map((key) => (required.includes(key) ? `--${key} …` : `[--${key} …]`)).join(" ");
    return `  ${tool.name} ${flags}${tool.name === "drive_upload" ? " [--file PATH]" : ""}\n      ${tool.description}`;
  });
  return ["Usage: noyau-google.mjs status | tools | approval ID | <tool> [--option value…] [--no-wait]", "", ...lines].join("\n");
}

async function main(argv) {
  const command = argv[0];
  if (!command || command === "help" || command === "--help") return process.stdout.write(`${usage()}\n`);
  const { token } = await agentContext({ dataDir });
  if (!token) throw new Error("Noyau token missing (NOYAU_AGENT_TOKEN).");
  const caller = process.env.NOYAU_SESSION_ID;
  const request = async (method, pathname, body) => {
    const response = await fetch(`${apiUrl}${pathname}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(caller ? { "x-noyau-caller": caller } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90_000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  };
  const follow = async (id) => {
    const deadline = Date.now() + APPROVAL_WAIT_MS;
    let approval;
    do {
      ({ approval } = await request("GET", `/api/google/calls/${encodeURIComponent(id)}?wait=50000`));
    } while ((approval.status === "pending" || approval.status === "running") && Date.now() < deadline);
    return approval;
  };

  if (command === "status" || command === "tools") return print(await request("GET", "/api/google/tools"));
  if (command === "approval") return print((await request("GET", `/api/google/calls/${encodeURIComponent(argv[1] || "")}`)).approval);
  if (!GOOGLE_TOOL_PARAMS[command]) throw new Error(`Unknown command: ${command}\n\n${usage()}`);
  const { args, options } = parseFlags(command, argv.slice(1));
  if (options.file) args.contentBase64 = (await fs.readFile(options.file)).toString("base64");
  const reply = await request("POST", `/api/google/tools/${command}`, { arguments: args });
  if (reply.status !== "pending_approval") return print(reply.result);
  const { approval } = reply;
  process.stderr.write(`Waiting for your owner to approve ${command} in Noyau (request ${approval.id}).\n`);
  if (!options.wait) return print(approval);
  const decided = await follow(approval.id);
  print(decided);
  if (decided.status !== "done") process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
