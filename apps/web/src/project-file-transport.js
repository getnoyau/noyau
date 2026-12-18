// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

// Native WebViews cannot load private API URLs as static media or use browser downloads.
// In-memory preview cache: reopening an already-seen file does not download it again (capped at ~150 MB).
const blobCache = new Map();
const BLOB_CACHE_MAX = 150 * 1024 * 1024;
const cacheKey = (url) => String(url).replace(/([?&])(token|profile|grant)=[^&]*/g, "$1");
export async function readProjectFile(url, { fetcher = fetch, headers = {}, fresh = false } = {}) {
  const key = cacheKey(url);
  const hit = !fresh && blobCache.get(key);
  if (hit) { blobCache.delete(key); blobCache.set(key, hit); return hit; }
  const response = await fetcher(url, { credentials: "include", headers });
  if (!response.ok) throw new Error(tr("native.downloadFailed", response.status));
  const blob = await response.blob();
  if (blob.size < 40 * 1024 * 1024) {
    blobCache.set(key, blob);
    let total = 0; for (const item of blobCache.values()) total += item.size;
    for (const [oldKey, item] of blobCache) { if (total <= BLOB_CACHE_MAX) break; blobCache.delete(oldKey); total -= item.size; }
  }
  return blob;
}

export async function shareProjectFile(blob, filename, { writeFile, share }) {
  if (!filename || filename === "." || filename === ".." || /[/\\\x00-\x1f]/.test(filename)) throw new Error(tr("api.invalidFileName"));
  if (blob.size > 120 * 1024 * 1024) throw new Error(tr("native.fileTooLargeShareApp"));
  const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = "";
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const file = await writeFile({ path: `shared-files/${filename}`, data: btoa(binary), recursive: true });
  if (!file?.uri) throw new Error(tr("native.couldSaveFileLocally"));
  // A photo or video shared alone (no title): iOS then offers "Save Image" besides Files.
  const media = /\.(png|jpe?g|gif|webp|heic|mp4|mov|m4v)$/i.test(filename);
  try {
    await share(media ? { files: [file.uri], dialogTitle: tr("native.saveShareFile") } : { title: filename, files: [file.uri], dialogTitle: tr("native.saveShareFile") });
  } catch (error) {
    // Closing the share sheet is a choice, not a failure.
    if (/cancel/i.test(String(error?.message || error))) return;
    throw error;
  }
}
