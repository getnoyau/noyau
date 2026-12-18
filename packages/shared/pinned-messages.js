// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pinned messages: a key that survives index shifts, and the way back from a saved pin to its message.
const PREVIEW_MAX_CHARS = 220;

const time = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);
const directionOf = (item) => (item.direction === "in" ? "in" : "out");
const squash = (text) => String(text || "").replace(/\s+/g, " ").trim();

function textHash(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

export const pinPreview = (text) => squash(text).slice(0, PREVIEW_MAX_CHARS).trim();

// Never the position in the list: the window slides, history is compacted, the engine changes.
export function pinKey(message) {
  return message.id || `pin-${directionOf(message)}-${time(message.at)}-${textHash(pinPreview(message.text))}`;
}

// Pins saved with an index-based id (msg-out-199-…) resolve by date and side; the preview settles a tie.
export function findPinnedMessage(pin, messages) {
  const known = messages.filter((message) => !message.queuedItem && !message.pending);
  const byId = known.find((message) => message.id && message.id === pin.id);
  if (byId) return byId;
  const preview = squash(pin.preview);
  const hasPreview = (message) => Boolean(preview) && squash(message.text).startsWith(preview);
  const at = time(pin.at);
  if (!at) return known.findLast((message) => directionOf(message) === directionOf(pin) && hasPreview(message)) || null;
  const sameMoment = known.filter((message) => time(message.at) === at && directionOf(message) === directionOf(pin));
  return sameMoment.find(hasPreview) || sameMoment[0] || null;
}

// Marks each pinned message with the id of its pin.
export function markPinned(messages, pins) {
  if (!pins?.length) return messages;
  const pinIds = new Map();
  for (const pin of pins) {
    const message = findPinnedMessage(pin, messages);
    if (message && !pinIds.has(message)) pinIds.set(message, pin.id);
  }
  return pinIds.size ? messages.map((message) => (pinIds.has(message) ? { ...message, pinId: pinIds.get(message) } : message)) : messages;
}

// True once the loaded messages reach back past the pin: paging further cannot find it.
export function isPastPin(pin, messages) {
  const oldest = messages.find((message) => time(message.at));
  return Boolean(oldest && time(pin.at) && time(oldest.at) < time(pin.at));
}

// Messages read around an old pin, placed before the loaded ones. gapAt: where messages in between are missing, if any are.
export function withOlderWindow(older, messages) {
  const first = messages.find((message) => time(message.at));
  if (!older.length || !first) return { messages, gapAt: null };
  const before = older.filter((message) => time(message.at) < time(first.at));
  if (!before.length) return { messages, gapAt: null };
  const isContiguous = before.length < older.length;
  return {
    messages: [...before, ...(isContiguous ? messages : messages.map((message, index) => (index ? message : { ...message, afterGap: true })))],
    gapAt: isContiguous ? null : before.at(-1).at,
  };
}
