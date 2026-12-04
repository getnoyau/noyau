// SPDX-License-Identifier: AGPL-3.0-only
// Content shared into Noyau from the OS share sheet (Android intent, iOS extension, PWA share target).
// Pure helpers: the same shape whatever the source, so the sheet and the tests never see platform details.
export const SHARE_MAX_FILES = 20;
// Long text leaves as a file attachment (packages/shared/paste-attachment.js), so it may exceed the composer limit.
export const SHARE_MAX_TEXT = 200000;
export const SHARE_MAX_FILE_BYTES = 500 * 1024 * 1024;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"']+/i;
const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp", "image/heic": ".heic", "application/pdf": ".pdf", "text/plain": ".txt", "video/mp4": ".mp4", "video/quicktime": ".mov", "audio/mpeg": ".mp3" };

export function safeShareName(name, type = "", index = 0) {
  const base = String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (base) {
    if (base.length <= 120) return base;
    const ext = /\.[A-Za-z0-9]{1,10}$/.exec(base)?.[0] || "";
    return base.slice(0, 120 - ext.length) + ext;
  }
  const ext = EXTENSIONS[String(type).toLowerCase()] || "";
  return `${String(type).startsWith("image/") ? "image" : "fichier"}-${index + 1}${ext}`;
}

function safeUrl(value) {
  try {
    const text = String(value || "").trim();
    return /^https?:$/.test(new URL(text).protocol) ? text : "";
  } catch { return ""; }
}

// Raw payload -> { id, createdAt, subject, text, url, files, skipped, truncated } or null when nothing usable was shared.
export function normalizeShare(raw) {
  if (!raw || typeof raw !== "object" || !ID.test(String(raw.id || ""))) return null;
  const subject = String(raw.subject || raw.title || "").replace(/\s+/g, " ").trim().slice(0, 200);
  let text = typeof raw.text === "string" ? raw.text.replace(/\r\n?/g, "\n").trim() : "";
  const truncated = text.length > SHARE_MAX_TEXT;
  if (truncated) text = text.slice(0, SHARE_MAX_TEXT);
  const inText = URL_IN_TEXT.exec(text)?.[0] || "";
  // Keep the link as written in the text so it is recognised there and never repeated.
  const url = safeUrl(raw.url) || safeUrl(inText);
  // A shared link alone arrives as text on Android: keep it once, as the link.
  if (url && (text === url || text === String(raw.url || "").trim())) text = "";
  const seen = new Set();
  const all = (Array.isArray(raw.files) ? raw.files : []).filter((file) => file && ID.test(String(file.id || "")) && !seen.has(String(file.id)) && seen.add(String(file.id)));
  const files = all.slice(0, SHARE_MAX_FILES).map((file, index) => {
    const size = Number.isFinite(Number(file.size)) && Number(file.size) >= 0 && file.size !== null && file.size !== "" ? Number(file.size) : null;
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(String(file.type || "")) ? String(file.type).toLowerCase() : "";
    return { id: String(file.id), name: safeShareName(file.name, type, index), type, size, tooLarge: Boolean(file.tooLarge) || (size !== null && size > SHARE_MAX_FILE_BYTES) };
  });
  if (!files.length && !text && !url) return null;
  const createdAt = Number.isFinite(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : new Date(Number(raw.createdAt) || Date.now()).toISOString();
  return { id: String(raw.id), createdAt, subject, text, url, files, skipped: Math.max(0, all.length - files.length), truncated };
}

// Oldest first: the founder answers shares in the order they made them.
export function pendingShares(list) {
  return (Array.isArray(list) ? list : []).map(normalizeShare).filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function isImageShare(file) {
  return /^image\/(png|jpe?g|gif|webp|avif|heic|heif)$/.test(file?.type || "") || /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(file?.name || "");
}

export function fileExtension(name) {
  return (/\.[A-Za-z0-9]{1,10}$/.exec(String(name || ""))?.[0] || "").toLowerCase();
}

// Agents this profile can drive (upload checks the same right), most recently used first.
export function shareTargets(sessions, { recent = {}, query = "", projects = [] } = {}) {
  const projectName = (id) => projects.find((project) => project.id === id)?.name || "";
  const needle = String(query || "").trim().toLocaleLowerCase();
  return (Array.isArray(sessions) ? sessions : [])
    .filter((session) => session?.id && session.assistant !== "shell" && session.canDrive !== false && session.archived !== true)
    .filter((session) => !needle || [session.name, session.assistant, session.project?.name, projectName(session.projectId)].some((value) => String(value || "").toLocaleLowerCase().includes(needle)))
    .map((session, index) => ({ session, index, at: Number(recent?.[session.id]) || Date.parse(session.lastActivityAt || session.updatedAt || "") || 0 }))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map(({ session }) => session);
}

// Message queued for the agent: the founder's note, what was shared, then the composer's attachment lines.
export function buildShareMessage({ note = "", share, attachments = [], textAttached = false, attachmentLine = (path) => `Fichier joint : ${path}` }) {
  const parts = [String(note || "").trim()];
  if (share?.subject && share.subject !== share.text && share.subject !== share.url) parts.push(share.subject);
  if (share?.text && !textAttached) parts.push(share.text);
  if (share?.url && (textAttached || !String(share.text || "").includes(share.url))) parts.push(share.url);
  const lines = attachments.map((file) => attachmentLine(file.path)).join("\n");
  return [...parts, lines].filter(Boolean).join("\n\n");
}

export function shareSendError(error, { network, forbidden, tooLarge }) {
  if (error?.network || error?.status === 0) return network;
  if (error?.status === 413 || /volumineux|too large/i.test(error?.message || "")) return error?.message || tooLarge;
  if (/Session invalide|Invalid session/i.test(error?.message || "") || error?.status === 403) return forbidden;
  return error?.message || network;
}
