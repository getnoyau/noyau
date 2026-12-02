#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const [command = "status", ...rest] = process.argv.slice(2);
const STATES = ["doing", "waiting", "done"];
const pick = (text) => (typeof text === "string" ? text : text?.fr || text?.en || "");

const USAGE = `Usage :
  node scripts/noyau-playbook.mjs status [run]                    runs du projet, étapes et qui agit
  node scripts/noyau-playbook.mjs step <run> <étape> <état> [note] état : ${STATES.join(", ")}
  node scripts/noyau-playbook.mjs review --title <titre> [--text <texte> | --text-file <f>] [--caption <légende>]
       [--kind text|image|video|file] [--file <fichier du projet>] [--url <https>] [--at <date ISO>]
       [--run <run> --step <étape>] [--id <élément>]          soumet (ou resoumet) à la file « À valider »
  node scripts/noyau-playbook.mjs comments [élément]             retours du fondateur pas encore appliqués
  node scripts/noyau-playbook.mjs applied <élément> [commentaire…] marque les retours pris en compte (tous par défaut)`;

const FLAGS = new Set(["title", "text", "text-file", "caption", "kind", "file", "url", "at", "run", "step", "id"]);

// The caller is the agent session that runs this script (NOYAU_SESSION_ID, else the agent whose folder holds the cwd).
async function client() {
  const { token, sessions } = await agentContext({ dataDir });
  const cwd = path.resolve(process.cwd());
  const exact = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID] ? [process.env.NOYAU_SESSION_ID, sessions[process.env.NOYAU_SESSION_ID]] : null;
  const owner = exact || Object.entries(sessions)
    .filter(([, session]) => session?.cwd && (cwd === path.resolve(session.cwd) || cwd.startsWith(`${path.resolve(session.cwd)}${path.sep}`)))
    .sort((a, b) => path.resolve(b[1].cwd).length - path.resolve(a[1].cwd).length)[0];
  if (!owner) throw new Error("Agent appelant inconnu : lance la commande depuis un agent Noyau.");
  return async (pathname, options = {}) => {
    const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}${pathname}`, {
      ...options,
      headers: {
        authorization: token ? `Bearer ${token}` : "", "content-type": "application/json", "x-noyau-caller": owner[0],
        ...(owner[1]?.profileId ? { "x-noyau-profile": owner[1].profileId } : {}),
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Noyau : erreur ${response.status}`);
    return payload;
  };
}

export function parseFlags(args) {
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index].startsWith("--") ? args[index].slice(2) : "";
    if (!FLAGS.has(name) || args[index + 1] === undefined) throw new Error(`Option inconnue ou sans valeur : ${args[index]}\n${USAGE}`);
    flags[name] = args[index += 1];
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
  if (!body.id && !body.title) throw new Error(`--title requis (ou --id pour resoumettre).\n${USAGE}`);
  return body;
}

export function formatReview(item, { all = false } = {}) {
  const open = (item.comments || []).filter((comment) => comment.author?.kind === "founder" && !comment.appliedAt);
  const lines = [`${item.id} · ${item.status} · ${item.kind} · ${item.title}${item.runId ? ` (run ${item.runId}${item.stepId ? `, étape ${item.stepId}` : ""})` : ""}`];
  for (const comment of all ? item.comments || [] : open) lines.push(`  [${comment.id}] ${new Date(comment.at).toISOString()}${comment.appliedAt ? " · appliqué" : ""} : ${comment.text}`);
  if (!all && !open.length) lines.push("  Aucun retour en attente.");
  return lines.join("\n");
}

export function formatRun(run) {
  const lines = [`${pick(run.playbook?.title)} · run ${run.id} · ${run.status} · ${run.progress.done}/${run.progress.total}`];
  const phases = new Map();
  for (const step of run.steps) phases.set(step.phase, [...(phases.get(step.phase) || []), step]);
  for (const [phase, steps] of [...phases.entries()].sort((a, b) => a[0] - b[0])) {
    lines.push(`Phase ${phase + 1} :`);
    for (const step of steps) {
      const who = step.owner === "agent" ? (step.gate === "approve" ? "agent, puis validation" : "agent") : "fondateur";
      lines.push(`  [${step.state}] ${step.id} — ${pick(step.title)} (${who}${step.ready ? "" : ", attend " + (step.needs || []).join(", ")})${step.note ? ` · ${step.note}` : ""}`);
    }
  }
  return lines.join("\n");
}

async function main() {
  if (command === "help" || command === "--help") return console.log(USAGE);
  const api = await client();
  if (command === "status") {
    const query = rest[0] ? `?run=${encodeURIComponent(rest[0])}` : "";
    const { runs } = await api(`/api/agent/playbooks${query}`);
    console.log(runs.length ? runs.map(formatRun).join("\n\n") : "Aucun playbook dans ce projet.");
    return;
  }
  if (command === "step") {
    const [run, step, state, ...note] = rest;
    if (!run || !step || !STATES.includes(state)) throw new Error(USAGE);
    const view = await api(`/api/agent/playbooks/${encodeURIComponent(run)}/steps/${encodeURIComponent(step)}`, { method: "POST", body: JSON.stringify({ state, note: note.join(" ") }) });
    const saved = view.steps.find((item) => item.id === step);
    console.log(`${step} : ${saved?.state}${saved?.state === "waiting" && state === "done" ? " (en attente de la validation du fondateur)" : ""}`);
    return;
  }
  if (command === "review") {
    const item = await api("/api/agent/reviews", { method: "POST", body: JSON.stringify(await reviewBody(parseFlags(rest))) });
    console.log(`${item.id} : en attente de validation (${item.revisions.length ? `révision ${item.revisions.length}` : "nouveau"}).`);
    return;
  }
  if (command === "comments") {
    const query = rest[0] ? `?item=${encodeURIComponent(rest[0])}` : "?status=pending";
    const { items } = await api(`/api/agent/reviews${query}`);
    const shown = rest[0] ? items : items.filter((item) => (item.comments || []).some((comment) => comment.author?.kind === "founder" && !comment.appliedAt));
    console.log(shown.length ? shown.map((item) => formatReview(item, { all: Boolean(rest[0]) })).join("\n\n") : "Aucun retour en attente.");
    return;
  }
  if (command === "applied") {
    const [id, ...comments] = rest;
    if (!id) throw new Error(USAGE);
    const item = await api(`/api/agent/reviews/${encodeURIComponent(id)}/applied`, { method: "POST", body: JSON.stringify({ comments }) });
    console.log(formatReview(item));
    return;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
