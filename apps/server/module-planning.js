// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
import path from "node:path";

const ENTRY_PATTERN = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TIMER_PATTERN = /^[a-zA-Z0-9@_.:-]+\.timer$/;
const KINDS = new Set(["publication", "preparation", "queue", "boost"]);

function text(value, fallback, max) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  return (clean || fallback).slice(0, max);
}

// Schedules a module manifest declares: the agent map links their timers to the module.
export function planningConfig(raw, homeDir) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).map((entry) => {
    const kind = KINDS.has(entry?.kind) ? entry.kind : "publication";
    if (!ENTRY_PATTERN.test(String(entry?.id || ""))) throw publicError("invalid-module-schedule", "Invalid module schedule.");
    if (entry.unit && !TIMER_PATTERN.test(entry.unit)) throw publicError("invalid-schedule-timer", "Invalid schedule timer.");
    if (!["queue", "boost"].includes(kind) && !entry.unit) throw publicError("schedule-timer-missing", "Schedule timer missing.");
    const channels = (Array.isArray(entry.channels) ? entry.channels : []).slice(0, 6).map((channel) => text(channel, "", 30)).filter(Boolean);
    const homeFile = (value) => {
      const file = path.resolve(String(value || "").replace(/^~(?=\/)/, homeDir));
      if (!file.startsWith(`${path.resolve(homeDir)}${path.sep}`) || !file.endsWith(".json")) throw publicError("invalid-schedule-file", "Invalid schedule file.");
      return file;
    };
    const field = (value, fallback) => (/^[a-zA-Z0-9_]{1,40}$/.test(String(value || "")) ? value : fallback);
    const list = (value, fallback) => (Array.isArray(value) ? value : fallback).slice(0, 8).map(String);
    let queue = null;
    if (kind === "queue") {
      queue = {
        file: homeFile(entry.queue?.file),
        at: field(entry.queue.at, "publishAt"),
        doneAt: field(entry.queue.doneAt, "postedAt"),
        status: field(entry.queue.status, "status"),
        title: field(entry.queue.title, "caption"),
        pending: list(entry.queue.pending, ["todo", "retry"]),
        done: list(entry.queue.done, ["done"]),
        failed: list(entry.queue.failed, ["failed"]),
      };
    }
    // JSON state of a proposal (e.g. weekly edition): preview of the valid text and status, read-only.
    const state = entry.state ? { file: homeFile(entry.state.file), preview: field(entry.state.preview, "text"), status: field(entry.state.status, "status") } : null;
    const enabledEnv = /^[A-Z][A-Z0-9_]{0,60}$/.test(String(entry.enabledEnv || "")) ? entry.enabledEnv : null;
    // Channels/label specific to a slot (e.g. 08:00 newsletter, 18:00 newsletter + social).
    const slots = (Array.isArray(entry.slots) ? entry.slots : []).slice(0, 24).filter((slot) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(slot?.at || ""))).map((slot) => ({
      at: slot.at,
      ...(Array.isArray(slot.channels) ? { channels: slot.channels.slice(0, 6).map((channel) => text(channel, "", 30)).filter(Boolean) } : {}),
      ...(slot.label ? { label: text(slot.label, entry.id, 60) } : {}),
    }));
    // group = per-occurrence boost (occurrences["YYYY-MM-DD:group"]); keys = global switch (slots[key]).
    let boost = null;
    if (entry.boost) {
      const keyPattern = /^[a-z0-9][a-z0-9-]{0,40}$/;
      const group = keyPattern.test(String(entry.boost.group || "")) ? entry.boost.group : null;
      const keys = group ? [] : (Array.isArray(entry.boost.keys) ? entry.boost.keys : []).slice(0, 8).map(String).filter((key) => keyPattern.test(key));
      if (!group && !keys.length) throw publicError("invalid-schedule-boost", "Invalid schedule boost.");
      boost = { file: homeFile(entry.boost.file), group, keys, at: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(entry.boost.at || "")) ? entry.boost.at : null };
    }
    if (kind === "boost" && !boost) throw publicError("schedule-boost-missing", "Schedule boost missing.");
    return { id: entry.id, kind, unit: entry.unit || null, label: text(entry.label, entry.id, 60), channels, slots, queue, state, enabledEnv, boost };
  });
}
