// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What was waiting to be sent, published or run when the copy was made. The machine that was replaced may have done it
// since, so none of it goes on its own after a takeover: it is listed, and a person decides.
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { nextAfter } from "../reminders.js";

const LISTED = 200;
const label = (value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 140);

/**
 * Run on the restored data before any service reads it.
 * `record` is given the list before any file changes: a crash in between loses nothing.
 * @param {string} dataDir @param {{ now?: () => number, record?: (held: object[]) => Promise<any> }} [options]
 * @returns {Promise<{ kind: "comment" | "reminder" | "workflow", title: string, at: string | null }[]>}
 */
export async function settle(dataDir, { now = Date.now, record = async () => {} } = {}) {
  const writes = [];
  const rewrite = async (file, apply) => {
    const value = await readJsonFile(file, null);
    if (value && apply(value)) writes.push([file, value]);
  };
  const held = [];
  const add = (kind, title, at) => { if (held.length < LISTED) held.push({ kind, title: label(title), at: at ? new Date(at).toISOString() : null }); };

  await rewrite(path.join(dataDir, "comments.json"), (projects) => {
    let changed = false;
    for (const state of Object.values(projects)) for (const card of state?.cards || []) {
      if (card.status === "ready" && card.mode === "auto" && !card.needsPerson) card.needsPerson = true;
      else if (card.status === "sending") Object.assign(card, { status: "unknown", sendingBy: null, decidedAt: now(), detail: "Another machine was sending this comment; check the post before sending again." });
      else continue;
      add("comment", `${card.network || ""} ${card.text || card.comment || card.draft || ""}`, card.createdAt);
      changed = true;
    }
    return changed;
  });

  await rewrite(path.join(dataDir, "reminders.json"), (reminders) => {
    let changed = false;
    for (const [id, reminder] of Object.entries(reminders)) {
      if (!Number.isFinite(reminder?.at) || reminder.at > now()) continue;
      add("reminder", reminder.title, reminder.at);
      const next = reminder.repeat && reminder.repeat !== "none" ? nextAfter(reminder.at, reminder.repeat, now(), reminder.anchorDay) : null;
      if (next === null) delete reminders[id]; else reminder.at = next;
      changed = true;
    }
    return changed;
  });

  await rewrite(path.join(dataDir, "workflows", "state.json"), (state) => {
    let changed = false;
    for (const run of state.runs || []) {
      if (!["running", "queued"].includes(run?.status)) continue;
      Object.assign(run, { status: "failed", error: "Interrupted by a takeover." });
      add("workflow", run.name || run.workflowId || run.id, run.startedAt || run.createdAt);
      changed = true;
    }
    return changed;
  });

  await record(held);
  for (const [file, value] of writes) await writeJsonAtomic(file, value, { mode: 0o600 });
  return held;
}
