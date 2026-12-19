// SPDX-License-Identifier: AGPL-3.0-only
import { isNative, shareNativeProjectFile } from "./native-mobile.js";
import { tr } from "./i18n.js";
import { sessionAuthHeaders } from "./session-token.js";
import { depositPrecedes, timeOf } from "../../../packages/shared/file-delivery-time.js";

export function formatFileBytes(bytes) {
  if (!bytes || bytes === 0) return "0 o";
  const k = 1024;
  const sizes = ["o", "Ko", "Mo", "Go"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return i === 0 ? `${bytes} o` : `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

export function getFileIcon(ext) {
  const e = String(ext || "").toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".bmp", ".ico"].includes(e)) return "🖼️";
  if ([".pdf"].includes(e)) return "📕";
  if ([".mp4", ".webm", ".mov", ".mkv"].includes(e)) return "🎬";
  if ([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"].includes(e)) return "🎵";
  if ([".csv", ".tsv", ".xlsx", ".xls"].includes(e)) return "📊";
  if ([".zip", ".tar", ".gz", ".rar", ".7z", ".apk", ".ipa", ".aab"].includes(e)) return "📦";
  if ([".js", ".jsx", ".ts", ".tsx", ".py", ".sh", ".bash", ".zsh", ".json", ".html", ".css", ".sql", ".rs", ".go", ".c", ".cpp"].includes(e)) return "💻";
  if ([".md", ".markdown", ".txt", ".doc", ".docx", ".log"].includes(e)) return "📝";
  return "📁";
}

export function getFileCategory(ext) {
  const e = String(ext || "").toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico"].includes(e)) return "image";
  if ([".pdf"].includes(e)) return "pdf";
  if ([".pptx"].includes(e)) return "slides";
  if ([".mp4", ".webm", ".mov", ".mkv"].includes(e)) return "video";
  if ([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"].includes(e)) return "audio";
  if ([".csv", ".tsv"].includes(e)) return "csv";
  if ([".json"].includes(e)) return "json";
  if ([".md", ".markdown"].includes(e)) return "markdown";
  if ([".html", ".htm"].includes(e)) return "html";
  if ([
    ".txt", ".text", ".log", ".env", ".sh", ".bash", ".zsh", ".js", ".mjs", ".cjs", ".jsx",
    ".ts", ".tsx", ".css", ".scss", ".sass", ".less", ".py", ".yml", ".yaml",
    ".xml", ".sql", ".rs", ".go", ".c", ".cpp", ".h", ".hpp", ".php", ".rb", ".toml", ".ini",
    ".conf", ".diff", ".patch", ".dockerfile", ".gitignore", ".gitattributes"
  ].includes(e)) return "text";
  return "other";
}

export function getFileBadgeClass(ext) {
  const cat = getFileCategory(ext);
  if (cat === "image") return "image";
  if (cat === "pdf" || cat === "slides") return "pdf";
  if (["csv", "json"].includes(cat)) return "data";
  if (["audio", "video"].includes(cat)) return "media";
  return "";
}

export function getMimeType(ext) {
  const e = String(ext || "").toLowerCase();
  if (e === ".png") return "image/png";
  if (e === ".jpg" || e === ".jpeg") return "image/jpeg";
  if (e === ".gif") return "image/gif";
  if (e === ".webp") return "image/webp";
  if (e === ".svg") return "image/svg+xml";
  if (e === ".bmp") return "image/bmp";
  if (e === ".ico") return "image/x-icon";
  if (e === ".pdf") return "application/pdf";
  if (e === ".pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (e === ".mp4") return "video/mp4";
  if (e === ".webm") return "video/webm";
  if (e === ".mp3") return "audio/mpeg";
  if (e === ".wav") return "audio/wav";
  if (e === ".ogg") return "audio/ogg";
  if (e === ".json") return "application/json";
  if (e === ".csv") return "text/csv";
  if (e === ".md" || e === ".markdown") return "text/markdown";
  return "application/octet-stream";
}

export function parseCsvRows(text) {
  if (!text) return { headers: [], rows: [] };
  const firstLine = text.split(/\r?\n/)[0] || "";
  let delimiter = ",";
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (semis > commas && semis > tabs) delimiter = ";";
  else if (tabs > commas && tabs > semis) delimiter = "\t";

  const rows = [];
  let currentRow = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentCell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = "";
    } else if ((char === "\r" || char === "\n") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") i++;
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== "")) rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += char;
    }
  }
  if (currentCell || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c !== "")) rows.push(currentRow);
  }

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0];
  const bodyRows = rows.slice(1);
  return { headers, rows: bodyRows };
}

export function detectProjectFiles(text, files) {
  if (!text || !Array.isArray(files) || !files.length) return [];
  const lowerText = text.toLowerCase();
  const seen = new Set();
  return files.filter((file) => {
    const name = file?.name?.trim().toLowerCase();
    if (!name || name.length < 3 || seen.has(file.name) || !lowerText.includes(name)) return false;
    seen.add(file.name);
    return true;
  });
}

const MEDIA_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v" };
export function mediaType(filename) { return MEDIA_TYPES[String(filename).split(".").pop().toLowerCase()] || ""; }

// iPhone/iPad: a download link only offers "Save to Files". The system share sheet for a photo or video offers "Save Image".
export async function saveBlob(blob, filename, { nav = typeof navigator !== "undefined" ? navigator : null } = {}) {
  const type = mediaType(filename);
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  if (type && touch && nav?.share && typeof File === "function") {
    const file = new File([blob], filename, { type });
    if (nav.canShare?.({ files: [file] })) {
      try { await nav.share({ files: [file] }); return; }
      catch (error) { if (error?.name === "AbortError") return; }
    }
  }
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.style.display = "none";
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { window.URL.revokeObjectURL(url); a.remove(); }, 1000);
}

export async function downloadProjectFile(projectId, filename, { isNative: native = isNative } = {}) {
  try {
    const headers = sessionAuthHeaders(undefined, native);
    const profile = typeof localStorage !== "undefined" ? localStorage.getItem("noyau:profile") : "";
    if (profile) headers["x-noyau-profile"] = profile;

    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(filename)}`, {
      credentials: "include",
      headers,
    });
    if (!response.ok) {
      throw new Error(tr("common.error2", response.status));
    }
    const blob = await response.blob();
    if (native) {
      await shareNativeProjectFile(blob, filename);
      return;
    }
    await saveBlob(blob, filename);
  } catch (error) {
    if (typeof window !== "undefined") {
      // The dialog host replaces window.alert with the styled dialog; this module stays free of React.
      window.alert(tr("common.downloadFailed", error.message));
    }
    throw error;
  }
}

// Adds a file to the project's shared files; the server renames it when the name is taken, so the stored name is returned.
export async function uploadProjectFile(projectId, blob, filename) {
  const headers = sessionAuthHeaders();
  const profile = localStorage.getItem("noyau:profile");
  if (profile) headers["x-noyau-profile"] = profile;
  const body = new FormData();
  body.append("file", new File([blob], filename, { type: blob.type }));
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files`, { method: "POST", credentials: "include", headers, body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || tr("common.error2", response.status));
  window.dispatchEvent(new Event("noyau:files"));
  return result.file?.name || filename;
}

const fileKey = (file, fallback = "") => `${file.projectId || fallback}/${file.name}`;

export function mergeFiles(mentioned, delivered = []) {
  const seen = new Set(mentioned.map((file) => file.name));
  return [...mentioned, ...delivered.filter((file) => !seen.has(file.name))];
}

// Ties each dropped file to the reply that follows the drop, or to the last one if the agent has not replied yet.
export function attachFileDeliveries(messages, deliveries, files = []) {
  const attached = new Map();
  const replies = messages.filter((message) => message.direction === "out" && message.at && message.stableId);
  if (!replies.length || !deliveries.length) return attached;
  const live = new Map(files.map((file) => [fileKey(file), file]));
  const oldest = timeOf(messages[0].at);
  for (const delivery of deliveries) {
    // Relayed from another agent: the server already chose the reply that names the file.
    if (delivery.replyAt) {
      const reply = replies.find((message) => timeOf(message.at) === timeOf(delivery.replyAt) && String(message.text || "").includes(delivery.name));
      const list = attached.get(reply?.stableId) || [];
      if (reply && !list.some((file) => file.name === delivery.name)) attached.set(reply.stableId, [...list, live.get(fileKey(delivery)) || delivery]);
      continue;
    }
    // Drop older than the loaded page: it will reappear when scrolling up the thread.
    if (timeOf(delivery.at) < oldest) continue;
    // No reply yet after the drop: it will show on the next one, not on an unrelated older one.
    const target = replies.find((message) => depositPrecedes(delivery.at, message.at));
    if (!target) continue;
    const list = attached.get(target.stableId) || [];
    list.push(live.get(fileKey(delivery)) || delivery);
    attached.set(target.stableId, list);
  }
  return attached;
}
