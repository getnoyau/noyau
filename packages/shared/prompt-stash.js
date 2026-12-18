// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Prompt stash: drafts set aside (text and attachments), 100 at most, never erased automatically.
export const PROMPT_STASH_LIMIT = 100;
export const PROMPT_STASH_KEY = "noyau:prompt-stash";

export function readStash(storage) {
  try {
    const list = JSON.parse(storage?.getItem(PROMPT_STASH_KEY) || "[]");
    return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.id === "string" && (entry.text || entry.attachments?.length)) : [];
  } catch { return []; }
}

export function writeStash(storage, list) {
  try { storage?.setItem(PROMPT_STASH_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

// Full: refused rather than silently losing the oldest.
export function stashPrompt(list, { text = "", attachments = [], origin = "" }, { now = Date.now(), id = `stash-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}` } = {}) {
  const body = String(text || "");
  if (!body.trim() && !attachments.length) return { list, entry: null, reason: "empty" };
  if (list.length >= PROMPT_STASH_LIMIT) return { list, entry: null, reason: "full" };
  const duplicate = list.find((entry) => entry.text === body && JSON.stringify(entry.attachments || []) === JSON.stringify(attachments));
  if (duplicate) return { list: [{ ...duplicate, at: now }, ...list.filter((entry) => entry !== duplicate)], entry: duplicate, reason: "duplicate" };
  const entry = { id, text: body, attachments, origin: String(origin || "").slice(0, 120), at: now };
  return { list: [entry, ...list], entry, reason: null };
}

export const unstash = (list, id) => list.filter((entry) => entry.id !== id);

export function stashTitle(entry) {
  const line = String(entry?.text || "").split("\n").map((value) => value.trim()).find(Boolean);
  return line ? line.slice(0, 90) : (entry?.attachments || []).map((file) => file.name).join(", ").slice(0, 90);
}
