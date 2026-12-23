#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Mission progress (Missions view) and tracked figures and reports (Reports tab of the project), kept by the agents.
import { compactJson, print } from "./agent-cli.mjs";
// Noyau runs locally with a self-signed certificate: Node's TLS warning would only pollute the output.
process.emitWarning = () => {};
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";
import { progressCounts, renderProgress } from "../apps/server/mission-progress.js";
import { isStaleFigure } from "../packages/shared/tracked-figures.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));

const USAGE = `Usage: node scripts/noyau-board.mjs <command> [...] [--project <name>]

  list                                   Missions and figures of the project
  show <board>                           Objective, features, figures and reports, with their IDs
  set <board> [--title T] [--objective O]   Create or rename a board and become its owner

Mission progress, shown in the Missions view:
  progress <board> [--json]              Feature list, with proofs
  progress <board> set <feature> [--status planned|inProgress|review|done|blocked] [--test T] [--commit SHA] [--capture C] [--note N] [--title T] [--json]
    blocked needs the exact question for the founder: --question Q [--choices "A|B"] (offered as buttons); the answer comes back in your conversation
    review = finished, waiting for its merge or for the founder: no reminder. With --commit SHA it turns done once that commit is merged; otherwise the founder closes it
  progress <board> rm <feature>

Figures and reports, shown in the Reports tab of the project:
  kpi <board> <label> <value> [--note N] Same label = update: the tab shows the change and its history
  kpi <board> <label> --remove
  report <board> <title> (--url https://… | --file report.html|pdf|png) [--date YYYY-MM-DD]
  report-rm <board> <report-id>

<board> = one mission or one theme, as a short lowercase ID (e.g. csv-export, backlinks); the first write creates it.
A figure is a lasting measure: a number and its unit, no date or cycle number in the label, the context in --note.
Republish it even when it has not moved, and remove the ones you no longer follow: past two weeks it is filed as not updated. Ask for an approval in your conversation with the founder.`;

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
    const body = options.remove ? { label, remove: true } : { label, value: need(positional[3], "KPI value required."), ...(options.note !== undefined ? { note: String(options.note) } : {}), agentId, agentName };
    const { kpis } = await api(`/${seg(need(board, "Board required."))}/kpis`, send("PUT", body));
    print(kpis);
    const stale = kpis.filter((kpi) => isStaleFigure(kpi)).map((kpi) => `"${kpi.label}"`);
    if (stale.length) process.stderr.write(`Not updated for two weeks on ${board}: ${stale.join(", ")}. Republish each one under the same label, or remove it with --remove.\n`);
  } else if (command === "report") {
    const title = need(positional.slice(2).join(" "), "Report title required.");
    const body = { title, date: options.date, agentId, agentName };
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
      const body = { feature, agentId, agentName };
      for (const key of ["status", "test", "commit", "capture", "note", "title", "question", "choices"]) if (options[key] !== undefined) body[key] = options[key] === true ? "" : String(options[key]);
      const result = await api("/" + id + "/features", send("PUT", body));
      print(compactJson ? result : `${result.created ? "Added" : "Updated"} #${result.feature.id} [${result.feature.status}] ${result.feature.title} · ${result.progress.done}/${result.progress.total} done`);
    } else if (action === "rm") {
      const removed = await api(`/${id}/features/${seg(need(positional.slice(3).join(" "), "Feature required."))}`, { method: "DELETE" });
      print(compactJson ? removed : `Removed #${removed.id} ${removed.title}`);
    } else throw new Error(`Unknown progress action: ${action}\n\n${USAGE}`);
  } else {
    throw new Error(`Unknown command: ${command}\n\n${USAGE}`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
