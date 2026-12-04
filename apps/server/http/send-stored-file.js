// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { sendConfined } from "../safe-file.js";

const INLINE_CSP = "default-src 'self' blob: data:; script-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; sandbox";
// ETag/Last-Modified (304) and Range still apply: video, audio and PDF play without a full download.
export const STORED_FILE_CACHE = "private, max-age=60, must-revalidate";
const TEXT_TYPES = [
  [[".md", ".markdown"], "text/markdown; charset=utf-8"],
  [[".csv", ".tsv"], "text/csv; charset=utf-8"],
  [[".txt", ".log", ".env", ".sh", ".bash", ".zsh", ".conf", ".ini", ".toml", ".yml", ".yaml"], "text/plain; charset=utf-8"],
  [[".json"], "application/json; charset=utf-8"],
];

export const wantsInline = (request) => request.query.inline === "1" || request.query.inline === "true" || request.query.preview === "1";

// Project files and message attachments: inline preview headers, type, then a send confined to the file's folder.
// sandboxPdf keeps the CSP on PDFs too (the browser's PDF viewer then refuses them); cacheControl is set only when given.
export async function sendStoredFile(request, response, filePath, filename, { cacheControl = STORED_FILE_CACHE, sandboxPdf = false } = {}) {
  const isInline = wantsInline(request);
  response.setHeader("Content-Disposition", `${isInline ? "inline" : "attachment"}; filename="${encodeURIComponent(filename)}"`);
  const ext = path.extname(filename).toLowerCase();
  if (isInline) {
    response.setHeader("X-Frame-Options", "SAMEORIGIN");
    if (sandboxPdf || ext !== ".pdf") response.setHeader("Content-Security-Policy", INLINE_CSP);
  }
  const textType = TEXT_TYPES.find(([extensions]) => extensions.includes(ext))?.[1];
  if (textType) response.setHeader("Content-Type", textType);
  else response.type(ext || "application/octet-stream");
  if (cacheControl) response.setHeader("Cache-Control", cacheControl);
  await sendConfined(request, response, filePath, [path.dirname(filePath)]);
}
