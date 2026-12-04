// SPDX-License-Identifier: AGPL-3.0-only
// Goal set with /goal, carried over when a quota switch relaunches the agent on another account or engine.
import path from "node:path";
import { hasSlashCommand } from "../../packages/shared/slash-commands.js";

const MAX_OBJECTIVE = 4000;
const CLEAR = /^(clear|off|stop|cancel|reset|none|done|complete)$/i;
const KEEP = /^(pause|resume|status|show)$/i;
// Codex marks the thread goal usage_limited when the account hits its limit; paused/blocked/complete are deliberate.
const CODEX_LIVE = ["active", "usage_limited", "budget_limited"];

/** `{ objective }`, `{ clear: true }`, or null when the text does not change the goal. */
export function parseGoalCommand(text) {
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(String(text || "").trim());
  if (!match) return null;
  const rest = String(match[1] || "").trim();
  if (!rest || KEEP.test(rest)) return null;
  if (CLEAR.test(rest)) return { clear: true };
  return { objective: rest.slice(0, MAX_OBJECTIVE) };
}

/** Metadata after the user sent `text`, or null when nothing changes. */
export function metadataWithGoal(metadata, text, now = new Date()) {
  const command = parseGoalCommand(text);
  if (!command || !metadata) return null;
  if (command.clear) return metadata.goal ? { ...metadata, goal: null } : null;
  if (metadata.goal?.objective === command.objective) return null;
  return { ...metadata, goal: { objective: command.objective, at: now.toISOString() } };
}

/** Active Codex thread goal read from the CODEX_HOME state database (null if none or unreadable). */
export async function readCodexGoal(home, threadId, { open = openReadOnly } = {}) {
  if (!home || !threadId) return null;
  let database = null;
  try {
    database = await open(path.join(home, "goals_1.sqlite"));
    const row = database.prepare("SELECT objective, status, updated_at_ms FROM thread_goals WHERE thread_id = ?").get(String(threadId));
    if (!row || !CODEX_LIVE.includes(row.status) || !String(row.objective || "").trim()) return null;
    return { objective: String(row.objective).trim().slice(0, MAX_OBJECTIVE), at: new Date(Number(row.updated_at_ms) || Date.now()).toISOString(), source: "codex" };
  } catch {
    return null;
  } finally {
    try { database?.close(); } catch {}
  }
}

async function openReadOnly(file) {
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(file, { readOnly: true });
}

/** Goal kept by Noyau, else the one the engine stored itself (Codex goals set straight in the terminal). */
export async function currentGoal(metadata, { codexHome = null, readCodex = readCodexGoal } = {}) {
  if (metadata?.goal?.objective) return metadata.goal;
  if (metadata?.assistant === "codex" && metadata.threadId) return readCodex(codexHome, metadata.threadId);
  return null;
}

/**
 * Messages to send after a switch: the engine's own /goal when it has one, otherwise the resume text
 * carrying the objective so the agent keeps working toward it.
 */
export function resumeWithGoal(assistant, resumeText, goal) {
  if (!goal?.objective) return [resumeText];
  if (hasSlashCommand(assistant, "/goal")) return [`/goal ${goal.objective}`];
  return [`${resumeText}\n\nActive goal (set with /goal before the switch): ${goal.objective}\nKeep working until this goal is reached.`];
}

/** Line added to a handover prompt so the next engine inherits the goal. */
export function handoverGoalLine(goal) {
  return goal?.objective ? `\n\nActive goal (set with /goal): ${goal.objective}\nKeep working until this goal is reached.` : "";
}
