// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Long paste: beyond the threshold, or if it no longer fits in the message, it becomes an attachment.
export const COMPOSER_LIMIT = 16384;
const PASTE_ATTACHMENT_THRESHOLD = 8000;

export function pasteDecision(text, { draftLength = 0, selectionLength = 0, limit = COMPOSER_LIMIT, threshold = PASTE_ATTACHMENT_THRESHOLD, inline = false } = {}) {
  const length = String(text || "").length;
  const fits = draftLength - selectionLength + length <= limit;
  if (!length) return "inline";
  if (!fits) return "attach";
  return !inline && length >= threshold ? "attach" : "inline";
}

function extensionFor(text) {
  const body = String(text).trim();
  if (/^[[{]/.test(body)) { try { JSON.parse(body); return "json"; } catch { /* not JSON */ } }
  if (/^<(!doctype html|html|\?xml)/i.test(body)) return /^<\?xml/i.test(body) ? "xml" : "html";
  const lines = body.split("\n").slice(0, 40);
  // Log: most lines start with a timestamp or a level.
  if (lines.length >= 5 && lines.filter((line) => /^(\[?\d{4}-\d{2}-\d{2}|\[?\d{2}:\d{2}:\d{2}|\[?(INFO|WARN|ERROR|DEBUG|TRACE)\b)/.test(line)).length >= lines.length * 0.6) return "log";
  if (lines.filter((line) => /^(diff --git|@@ |\+\+\+ |--- )/.test(line)).length >= 2) return "diff";
  return "txt";
}

// prefix: the UI language's word ("paste" in English), so the file name matches the person's language.
export function pasteFileName(text, date = new Date(), prefix = "collage") {
  const pad = (value) => String(value).padStart(2, "0");
  return `${String(prefix).normalize("NFD").replace(/[^\w-]+/g, "") || "collage"}-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.${extensionFor(text)}`;
}

export function pasteSummary(text) {
  const body = String(text || "");
  return { lines: body ? body.split("\n").length : 0, characters: body.length };
}
