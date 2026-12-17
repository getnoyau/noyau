#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Noyau tracking pages: each agent keeps its board (planned / in progress / for the user to decide / done, KPIs, reports).
import { compactJson, print } from "./agent-cli.mjs";
// Noyau runs locally with a self-signed certificate: Node's TLS warning would only pollute the output.
process.emitWarning = () => {};
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";
import { progressCounts, renderProgress } from "../apps/server/mission-progress.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));

const USAGE = `Usage: node scripts/noyau-board.mjs <command> [...] [--project <name>]

  list                                   List project boards and pending decisions
  show <board>                         Show all board content, including item IDs
  set <board> [--title T] [--objective O]   Create or update the board header and become its owner
  kpi <board> <label> <value> [--note N] | kpi <board> <label> --remove
  add <board> <column> <title> [--date YYYY-MM-DD] [--detail D] [--link https://…]
  edit <board> <item> [--title T] [--date D] [--detail D] [--link L]
  move <board> <item> <column>
  done <board> <item>               Shortcut for move … done
  ask <board> <title> [--detail D] [--link L]   Shortcut for add … waiting (requires a user decision)
  rm <board> <item>
  report <board> <title> (--url https://… | --file report.html|pdf|png) [--date D]
  report-rm <board> <report-id>
  delete-board <board>

  progress <board> [--json]              Feature list of a mission, with proofs
  progress <board> set <feature> [--status planned|inProgress|done|blocked] [--test T] [--commit SHA] [--capture C] [--note N] [--title T] [--json]
  progress <board> rm <feature>
  spec <board> [--json]                  Show the mission spec and its state (pending, approved, rejected, started)
  spec <board> submit [--file SPEC.md]   Submit the spec for the founder's approval

Columns: planned · inProgress · waiting (for a user decision) · done
<board> = short lowercase ID (e.g. marketing-auto). <item> = ID (#a1b2c3) or unique part of the title.`;

const FLAGS = new Set(["remove", "help"]);

function parse(argv) {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (FLAGS.has(key) || next === undefined || next.startsWith("--")) options[key] = true;
      else { options[key] = next; index += 1; }
    } else positional.push(arg);
  }
  return { positional, options };
}

async function context(projectOption) {
  // Agent-specific token (tied to its account) before the machine key; in a sandbox, the context comes from the API.
  const { token, sessions, projects } = await agentContext({ dataDir, projects: true });
  const allProjects = Object.entries(projects).filter(([, project]) => project && typeof project === "object" && project.name);
  const cwd = path.resolve(process.cwd());
  const exact = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID] ? [process.env.NOYAU_SESSION_ID, sessions[process.env.NOYAU_SESSION_ID]] : null;
  const owner = exact || Object.entries(sessions)
    .filter(([, session]) => session?.cwd && (cwd === path.resolve(session.cwd) || cwd.startsWith(`${path.resolve(session.cwd)}${path.sep}`)))
    .sort((a, b) => path.resolve(b[1].cwd).length - path.resolve(a[1].cwd).length || Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0))[0];
  let projectId = owner?.[1]?.projectId || null;
  if (projectOption) {
    const needle = String(projectOption).toLowerCase();
    const found = allProjects.find(([id]) => id === projectOption)
      || allProjects.find(([, project]) => project.name.toLowerCase() === needle)
      || allProjects.find(([, project]) => project.name.toLowerCase().includes(needle));
    if (!found) throw new Error(`Project '${projectOption}' not found. Available projects: ${allProjects.map(([, project]) => project.name).join(", ")}`);
    projectId = found[0];
  }
  if (!projectId) throw new Error("No project found for this agent. Add --project <name>.");
  const profileId = allProjects.find(([id]) => id === projectId)?.[1]?.profileId || owner?.[1]?.profileId || "";

  async function api(pathname, options = {}) {
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/projects/${encodeURIComponent(projectId)}/tracking${pathname}`, {
      ...options,
      headers: { authorization: token ? `Bearer ${token}` : "", "content-type": "application/json", ...(profileId ? { "x-noyau-profile": profileId } : {}) },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  }

  // The stable agent id outlives engine switches; older boards hold the session id.
  return { api, agentId: owner?.[1]?.agentId || owner?.[0] || null, agentName: owner?.[1]?.name || null };
}

const seg = (value) => encodeURIComponent(String(value || "").replace(/^#/, ""));
const need = (value, message) => { if (!value) throw new Error(`${message}\n\n${USAGE}`); return value; };

try {
  const { positional, options } = parse(process.argv.slice(2));
  const command = (positional[0] || "help").toLowerCase();
  if (["help", "-h", "--help"].includes(command) || options.help) {
    print(USAGE);
    process.exit(0);
  }
  const { api, agentId, agentName } = await context(options.project);
  const board = positional[1];
  const send = (method, body) => ({ method, body: JSON.stringify(body) });

  if (command === "list" || command === "ls") {
    print(await api(""));
  } else if (command === "show") {
    print(await api(`/${seg(need(board, "Board required."))}`));
  } else if (command === "set") {
    const body = { agentId, agentName };
    if (options.title !== undefined) body.title = String(options.title);
    if (options.objective !== undefined) body.objective = String(options.objective);
    const result = await api(`/${seg(need(board, "Board required."))}`, send("PUT", body));
    print({ board: result.id, title: result.title, agent: result.agentName });
  } else if (command === "kpi") {
    const label = need(positional[2], "KPI label required.");
    const body = options.remove ? { label, remove: true } : { label, value: need(positional[3], "KPI value required."), ...(options.note !== undefined ? { note: String(options.note) } : {}) };
    print((await api(`/${seg(need(board, "Board required."))}/kpis`, send("PUT", body))).kpis);
  } else if (command === "add" || command === "ask") {
    const column = command === "ask" ? "waiting" : need(positional[2], "Column required.");
    const title = need(positional.slice(command === "ask" ? 2 : 3).join(" "), "Title required.");
    const item = await api(`/${seg(need(board, "Board required."))}/items`, send("POST", { column, title, date: options.date, detail: options.detail, link: options.link, agentId, agentName }));
    print({ added: `#${item.id}`, column: item.column, title: item.title });
  } else if (command === "edit") {
    const body = {};
    for (const key of ["title", "date", "detail", "link"]) if (options[key] !== undefined) body[key] = options[key] === true ? "" : String(options[key]);
    const item = await api(`/${seg(need(board, "Board required."))}/items/${seg(need(positional[2], "Item required."))}`, send("PATCH", body));
    print({ updated: `#${item.id}`, column: item.column, title: item.title });
  } else if (command === "move" || command === "done") {
    const column = command === "done" ? "done" : need(positional[3], "Column required.");
    const item = await api(`/${seg(need(board, "Board required."))}/items/${seg(need(positional[2], "Item required."))}`, send("PATCH", { column }));
    print({ moved: `#${item.id}`, column: item.column, title: item.title });
  } else if (command === "rm") {
    const item = await api(`/${seg(need(board, "Board required."))}/items/${seg(need(positional[2], "Item required."))}`, { method: "DELETE" });
    print({ removed: `#${item.id}`, title: item.title });
  } else if (command === "report") {
    const title = need(positional.slice(2).join(" "), "Report title required.");
    const body = { title, date: options.date };
    if (options.url) body.url = String(options.url);
    else if (options.file) {
      const file = path.resolve(String(options.file));
      body.fileName = path.basename(file);
      body.content = (await fs.readFile(file)).toString("base64");
    } else throw new Error(`Provide --url https://… or --file <path>.\n\n${USAGE}`);
    const report = await api(`/${seg(need(board, "Board required."))}/reports`, send("POST", body));
    print({ report: report.id, title: report.title, url: report.url, file: report.file });
  } else if (command === "report-rm") {
    print(await api(`/${seg(need(board, "Board required."))}/reports/${seg(need(positional[2], "Report ID required."))}`, { method: "DELETE" }));
  } else if (command === "progress") {
    const id = seg(need(board, "Board required."));
    const action = (positional[2] || "show").toLowerCase();
    if (action === "show" || action === "list") {
      const current = await api(`/${id}`);
      const counts = progressCounts(current.features);
      print(compactJson ? { board: current.id, title: current.title, progress: counts, features: current.features } : renderProgress([current]) || `No features on ${current.id} yet. Add one: progress ${current.id} set "<feature>" --status planned`);
    } else if (action === "set") {
      const feature = need(positional.slice(3).join(" "), "Feature required.");
      const body = { feature };
      for (const key of ["status", "test", "commit", "capture", "note", "title"]) if (options[key] !== undefined) body[key] = options[key] === true ? "" : String(options[key]);
      const result = await api("/" + id + "/features", send("PUT", body));
      print(compactJson ? result : `${result.created ? "Added" : "Updated"} #${result.feature.id} [${result.feature.status}] ${result.feature.title} · ${result.progress.done}/${result.progress.total} done`);
    } else if (action === "rm") {
      const removed = await api(`/${id}/features/${seg(need(positional.slice(3).join(" "), "Feature required."))}`, { method: "DELETE" });
      print(compactJson ? removed : `Removed #${removed.id} ${removed.title}`);
    } else throw new Error(`Unknown progress action: ${action}\n\n${USAGE}`);
  } else if (command === "spec") {
    const id = seg(need(board, "Board required."));
    const action = (positional[2] || "show").toLowerCase();
    if (action === "submit") {
      const file = path.resolve(String(options.file && options.file !== true ? options.file : "SPEC.md"));
      const text = await fs.readFile(file, "utf8").catch(() => { throw new Error(`Cannot read ${file}. Write SPEC.md (goal, scope, acceptance criteria) or pass --file.`); });
      const spec = await api(`/${id}/spec`, send("PUT", { text, agentId, agentName }));
      print(compactJson ? spec : `Spec version ${spec.version} submitted: waiting for the founder's approval in Suivi. Do not start building before it is approved.`);
    } else if (action === "show") {
      const { spec = null } = await api(`/${id}`).catch((error) => (/not found/.test(error.message) ? {} : Promise.reject(error)));
      if (compactJson) print({ spec });
      else print(spec ? `Spec version ${spec.version} · ${spec.status}${spec.note ? ` · note: ${spec.note}` : ""}\n\n${spec.text}` : `No spec on ${board} yet. Submit one: spec ${board} submit --file SPEC.md`);
    } else throw new Error(`Unknown spec action: ${action}\n\n${USAGE}`);
  } else if (command === "delete-board") {
    print(await api(`/${seg(need(board, "Board required."))}`, { method: "DELETE" }));
  } else {
    throw new Error(`Unknown command: ${command}\n\n${USAGE}`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
