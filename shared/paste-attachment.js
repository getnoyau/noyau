// SPDX-License-Identifier: AGPL-3.0-only
// Collage long : au-delà du seuil, ou s'il ne tient plus dans le message, il part en pièce jointe.
export const COMPOSER_LIMIT = 16384;
export const PASTE_ATTACHMENT_THRESHOLD = 8000;

export function pasteDecision(text, { draftLength = 0, selectionLength = 0, limit = COMPOSER_LIMIT, threshold = PASTE_ATTACHMENT_THRESHOLD, inline = false } = {}) {
  const length = String(text || "").length;
  const fits = draftLength - selectionLength + length <= limit;
  if (!length) return "inline";
  if (!fits) return "attach";
  return !inline && length >= threshold ? "attach" : "inline";
}

function extensionFor(text) {
  const body = String(text).trim();
  if (/^[[{]/.test(body)) { try { JSON.parse(body); return "json"; } catch { /* pas du JSON */ } }
  if (/^<(!doctype html|html|\?xml)/i.test(body)) return /^<\?xml/i.test(body) ? "xml" : "html";
  const lines = body.split("\n").slice(0, 40);
  // Journal : la plupart des lignes commencent par un horodatage ou un niveau.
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
