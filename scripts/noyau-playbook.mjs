#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import "./agent-cli.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";
import { isMainScript } from "./main-script.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const [command = "status", ...rest] = process.argv.slice(2);
const STATES = ["doing", "waiting", "failed", "done"];
const pick = (text) => (typeof text === "string" ? text : text?.fr || text?.en || "");

const USAGE = `Usage:
  node scripts/noyau-playbook.mjs status [run]                    Show project runs, steps, and who acts next
  node scripts/noyau-playbook.mjs step <run> <step> <state> [note] [--proof <url|file:path|vault:NAME|text>] States: ${STATES.join(", ")}
       done needs its check to pass (the proof is verified when it can be); failed twice asks the founder one question
  node scripts/noyau-playbook.mjs prepare <run> <step> --value <id>=<text> [--value-file <id>=<file>]
       Values the person needs for their own step: they find them ready to copy, or already in the link they open.
       Repeat --value with the same id for several proposals, best first
  node scripts/noyau-playbook.mjs review --title <title> [--text <text> | --text-file <f>] [--caption <caption>]
       [--kind text|image|video|file] [--file <project file>] [--url <https>] [--at <ISO date>]
       [--run <run> --step <step>] [--id <item>]          Submit or resubmit an item for review
  node scripts/noyau-playbook.mjs comments [item]             Show outstanding feedback from the founder
  node scripts/noyau-playbook.mjs applied <item> [comment…] Mark feedback as applied (all by default)
  node scripts/noyau-playbook.mjs ask --run <run> [--step <step>] --question <text> [--option "A" --option "B" | --options "A,B"] [--wait] [--timeout <minutes>]
       Repeat --option for choices that hold a comma; --options splits on every comma.
       Ask the founder a yes/no (default) or a choice: a card with buttons on the run and a notification.
       --wait blocks until the answer and prints it (exit 2 on timeout: the answer still reaches your conversation)
  node scripts/noyau-playbook.mjs question <run> <question id> [--wait] [--timeout <minutes>]   Read (or wait for) an answer
  node scripts/noyau-playbook.mjs withdraw <run> <question id>   Take back a question that no longer matters
  node scripts/noyau-playbook.mjs existing-account <run> [--wait]   The account already exists: ask the founder, so that no password is made
  node scripts/noyau-playbook.mjs connections <run>        For a playbook that connects a plugin: which keys it has, and which accounts the plugin reads
  node scripts/noyau-playbook.mjs connect <run> <access>     Authorization URL for an access whose client ID and secret are in the vault:
       the founder approves it in Chrome, Noyau exchanges the code and stores the tokens`;

const FLAGS = new Set(["title", "text", "text-file", "caption", "kind", "file", "url", "at", "run", "step", "id", "question", "options", "option", "timeout", "value", "value-file"]);
const SWITCHES = new Set(["wait"]);
const POLL_MS = 45_000;
const DEFAULT_WAIT_MINUTES = 30;

// The caller is the agent session that runs this script (NOYAU_SESSION_ID, else the agent whose folder holds the cwd).
export async function client() {
  const { token, sessions } = await agentContext({ dataDir });
  const cwd = path.resolve(process.cwd());
  const exact = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID] ? [process.env.NOYAU_SESSION_ID, sessions[process.env.NOYAU_SESSION_ID]] : null;
  const owner = exact || Object.entries(sessions)
    .filter(([, session]) => session?.cwd && (cwd === path.resolve(session.cwd) || cwd.startsWith(`${path.resolve(session.cwd)}${path.sep}`)))
    .sort((a, b) => path.resolve(b[1].cwd).length - path.resolve(a[1].cwd).length)[0];
  if (!owner) throw new Error("Unknown calling agent. Run the command from a Noyau agent.");
  return async (pathname, options = {}) => {
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}${pathname}`, {
      ...options,
      headers: {
        authorization: token ? `Bearer ${token}` : "", "content-type": "application/json", "x-noyau-caller": owner[0],
        ...(owner[1]?.profileId ? { "x-noyau-profile": owner[1].profileId } : {}),
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
    return payload;
  };
}

export function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index].startsWith("--") ? args[index].slice(2) : "";
    if (SWITCHES.has(name)) { flags[name] = true; continue; }
    if (!FLAGS.has(name) || args[index + 1] === undefined) throw new Error(`Unknown option or missing value: ${args[index]}\n${USAGE}`);
    if (["option", "value", "value-file"].includes(name)) (flags[name] ||= []).push(args[index += 1]);
    else flags[name] = args[index += 1];
  }
  return flags;
}

export async function reviewBody(flags, readFile = (file) => fs.readFile(file, "utf8")) {
  const body = {};
  if (flags.id) body.id = flags.id;
  if (flags.title) body.title = flags.title;
  if (flags["text-file"]) body.text = await readFile(flags["text-file"]);
  else if (flags.text !== undefined) body.text = flags.text;
  if (flags.caption !== undefined) body.caption = flags.caption;
  if (flags.kind) body.kind = flags.kind;
  if (flags.file || flags.url) body.media = { ...(flags.file ? { file: flags.file } : {}), ...(flags.url ? { url: flags.url } : {}) };
  if (flags.at) body.scheduledAt = flags.at;
  if (flags.run) body.runId = flags.run;
  if (flags.step) body.stepId = flags.step;
  if (!body.id && !body.title) throw new Error(`Pass --title (or --id to resubmit).\n${USAGE}`);
  return body;
}

// --value id=text and --value-file id=path, each repeatable.
export async function preparedValues(flags, readFile = (file) => fs.readFile(file, "utf8")) {
  const values = {};
  const add = async (pair, read) => {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`Write <id>=<text>, not "${pair}".\n${USAGE}`);
    (values[pair.slice(0, at)] ||= []).push(await read(pair.slice(at + 1)));
  };
  for (const pair of flags.value || []) await add(pair, (text) => text);
  for (const pair of flags["value-file"] || []) await add(pair, readFile);
  if (!Object.keys(values).length) throw new Error(`Pass --value or --value-file.\n${USAGE}`);
  return values;
}

// --option once per choice, taken as written; else "A,B" or "A, B"; empty = yes / no in the founder's language.
export function questionBody(flags) {
  if (!flags.run || !flags.question) throw new Error(`Pass --run and --question.\n${USAGE}`);
  if (flags.option && flags.options !== undefined) throw new Error(`Pass --option (once per choice) or --options, not both.\n${USAGE}`);
  const options = (flags.option || String(flags.options || "").split(",")).map((option) => option.trim()).filter(Boolean);
  return { question: flags.question, ...(options.length ? { options } : {}), ...(flags.step ? { stepId: flags.step } : {}) };
}

export function formatQuestion(question) {
  const choices = question.options.join(" / ");
  if (question.withdrawn) return `${question.id} · withdrawn, no answer needed · ${question.question}`;
  if (!question.answer) return `${question.id} · waiting for the founder · ${question.question} [${choices}]`;
  const answer = [question.answer.option, question.answer.text].filter(Boolean).join(" — ");
  return `${question.id} · answered: ${answer} · ${question.question}`;
}

// Long-polls until the founder answers or the timeout ends; an answer taken back puts the wait on again.
async function waitAnswer(api, run, id, minutes) {
  const deadline = Date.now() + minutes * 60_000;
  let question = null;
  while (Date.now() < deadline) {
    question = await api(`/api/agent/playbooks/${encodeURIComponent(run)}/questions/${encodeURIComponent(id)}?waitMs=${Math.min(POLL_MS, Math.max(1000, deadline - Date.now()))}`);
    if (question.answer || question.withdrawn) return question;
  }
  return question;
}

export function formatReview(item, { all = false } = {}) {
  const open = (item.comments || []).filter((comment) => comment.author?.kind === "founder" && !comment.appliedAt);
  const lines = [`${item.id} · ${item.status} · ${item.kind} · ${item.title}${item.runId ? ` (run ${item.runId}${item.stepId ? `, step ${item.stepId}` : ""})` : ""}`];
  for (const comment of all ? item.comments || [] : open) lines.push(`  [${comment.id}] ${new Date(comment.at).toISOString()}${comment.appliedAt ? " · applied" : ""} : ${comment.text}`);
  if (!all && !open.length) lines.push("  No pending feedback.");
  return lines.join("\n");
}

export function formatRun(run) {
  const lines = [`${pick(run.playbook?.title)} · run ${run.id} · ${run.status} · ${run.progress.done}/${run.progress.total}`];
  const phases = new Map();
  for (const step of run.steps) phases.set(step.phase, [...(phases.get(step.phase) || []), step]);
  for (const [phase, steps] of [...phases.entries()].sort((a, b) => a[0] - b[0])) {
    lines.push(`Phase ${phase + 1} :`);
    for (const step of steps) {
      const who = step.owner === "agent" ? (step.gate === "approve" ? "agent, then approval" : "agent") : "founder";
      lines.push(`  [${step.state}] ${step.id} — ${pick(step.title)} (${who}${step.ready ? "" : ", depends on " + (step.needs || []).join(", ")})${step.note ? ` · ${step.note}` : ""}`);
    }
  }
  return lines.join("\n");
}

// Facts only: a key that works and an account that is read are two different things.
export function formatConnections({ plugin, name, isReady, keys, accounts, error }) {
  if (!isReady) return `${name} (${plugin}) is not installed or is turned off: node scripts/noyau-agent.mjs plugins install ${plugin}`;
  const keyLine = ({ service, title, entry, field, ok, linked, linkError }) => {
    if (!entry) return `  ${title}: no key in the vault yet`;
    if (linked) return `  ${title}: key checked and given to ${name}`;
    return `  ${title}: key in the vault${ok ? ", checked" : ", not checked"}, not given to ${name} by this playbook${linkError ? ` (${linkError})` : ""}. To give it: node scripts/noyau-agent.mjs plugins connect ${plugin} ${service} --vault "${entry}" ${field} --project <this project>`;
  };
  const accountLine = ({ network, handle, followers, on, read }) => `  ${network} ${handle}: ${Number.isFinite(followers) ? `${followers} followers${on ? ` on ${on}` : ""}` : read ? "connected, no figure read yet" : "followed, but nothing reads it"}`;
  return ["Keys:", ...(keys.length ? keys.map(keyLine) : ["  none"]), `Accounts in ${name} for this project:`, ...(accounts.length ? accounts.map(accountLine) : [`  none${error ? ` (${error})` : ""}`])].join("\n");
}

async function main() {
  if (command === "help" || command === "--help") return console.log(USAGE);
  const api = await client();
  if (command === "status") {
    const query = rest[0] ? `?run=${encodeURIComponent(rest[0])}` : "";
    const { runs } = await api(`/api/agent/playbooks${query}`);
    console.log(runs.length ? runs.map(formatRun).join("\n\n") : "No playbook in this project.");
    return;
  }
  if (command === "connections") {
    if (!rest[0]) throw new Error(USAGE);
    console.log(formatConnections(await api(`/api/agent/playbooks/${encodeURIComponent(rest[0])}/connections`)));
    return;
  }
  if (command === "step") {
    const [run, step, state, ...words] = rest;
    if (!run || !step || !STATES.includes(state)) throw new Error(USAGE);
    const at = words.indexOf("--proof");
    const proof = at >= 0 ? words.splice(at, 2)[1] : undefined;
    const view = await api(`/api/agent/playbooks/${encodeURIComponent(run)}/steps/${encodeURIComponent(step)}`, { method: "POST", body: JSON.stringify({ state, note: words.join(" "), ...(proof ? { proof } : {}) }) });
    const saved = view.steps.find((item) => item.id === step);
    console.log(`${step} : ${saved?.state}${saved?.state === "waiting" && state === "done" ? " (waiting for the founder's validation)" : ""}${saved?.hint ? `\n${saved.hint}` : ""}`);
    return;
  }
  if (command === "prepare") {
    const [run, step, ...flags] = rest;
    if (!run || !step) throw new Error(USAGE);
    const values = await preparedValues(parseFlags(flags));
    await api(`/api/agent/playbooks/${encodeURIComponent(run)}/steps/${encodeURIComponent(step)}/values`, { method: "POST", body: JSON.stringify({ values }) });
    console.log(`${step} : ${Object.keys(values).join(", ")} ready for the person.`);
    return;
  }
  if (command === "connect") {
    const [run, access] = rest;
    if (!run || !access) throw new Error(USAGE);
    const { url, redirectUri, expiresInMinutes } = await api(`/api/agent/playbooks/${encodeURIComponent(run)}/access/${encodeURIComponent(access)}/connect`, { method: "POST", body: "{}" });
    console.log([`Open in the founder's Chrome (valid ${expiresInMinutes} min, once): ${url}`, `Redirect URI the app must list: ${redirectUri}`, "Once the founder approves, Noyau stores the tokens in the vault: check with status."].join("\n"));
    return;
  }
  if (command === "review") {
    const item = await api("/api/agent/reviews", { method: "POST", body: JSON.stringify(await reviewBody(parseFlags(rest))) });
    console.log(`${item.id} : waiting for validation (${item.revisions.length ? `revision ${item.revisions.length}` : "new"}).`);
    return;
  }
  if (command === "comments") {
    const query = rest[0] ? `?item=${encodeURIComponent(rest[0])}` : "?status=pending";
    const { items } = await api(`/api/agent/reviews${query}`);
    const shown = rest[0] ? items : items.filter((item) => (item.comments || []).some((comment) => comment.author?.kind === "founder" && !comment.appliedAt));
    console.log(shown.length ? shown.map((item) => formatReview(item, { all: Boolean(rest[0]) })).join("\n\n") : "No feedback waiting.");
    return;
  }
  if (command === "applied") {
    const [id, ...comments] = rest;
    if (!id) throw new Error(USAGE);
    const item = await api(`/api/agent/reviews/${encodeURIComponent(id)}/applied`, { method: "POST", body: JSON.stringify({ comments }) });
    console.log(formatReview(item));
    return;
  }
  if (command === "withdraw") {
    if (!rest[0] || !rest[1]) throw new Error(USAGE);
    console.log(formatQuestion(await api(`/api/agent/playbooks/${encodeURIComponent(rest[0])}/questions/${encodeURIComponent(rest[1])}`, { method: "DELETE" })));
    return;
  }
  if (command === "existing-account") {
    if (!rest[0] || rest[0].startsWith("--")) throw new Error(USAGE);
    const flags = parseFlags(rest.slice(1));
    let question = await api(`/api/agent/playbooks/${encodeURIComponent(rest[0])}/existing-account`, { method: "POST", body: "{}" });
    if (flags.wait && !question.answer) {
      process.stderr.write("Waiting for the founder's answer (notified)...\n");
      question = await waitAnswer(api, rest[0], question.id, Number(flags.timeout) || DEFAULT_WAIT_MINUTES);
      if (!question.answer) process.exitCode = 2;
    }
    console.log(formatQuestion(question));
    return;
  }
  if (command === "ask" || command === "question") {
    if (command === "question" && (!rest[0] || !rest[1] || rest[0].startsWith("--"))) throw new Error(USAGE);
    const flags = parseFlags(command === "ask" ? rest : rest.slice(2));
    const run = command === "ask" ? flags.run : rest[0];
    let question = command === "ask"
      ? await api(`/api/agent/playbooks/${encodeURIComponent(run || "")}/questions`, { method: "POST", body: JSON.stringify(questionBody(flags)) })
      : await api(`/api/agent/playbooks/${encodeURIComponent(run || "")}/questions/${encodeURIComponent(rest[1] || "")}`);
    if (flags.wait && !question.answer) {
      process.stderr.write("Waiting for the founder's answer (notified)...\n");
      question = await waitAnswer(api, run, question.id, Number(flags.timeout) || DEFAULT_WAIT_MINUTES);
      if (!question.answer) process.exitCode = 2;
    }
    console.log(formatQuestion(question));
    return;
  }
  throw new Error(USAGE);
}

if (isMainScript(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
