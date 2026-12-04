// SPDX-License-Identifier: AGPL-3.0-only
// Native WebViews cannot load private API URLs as static media or use browser downloads.
// Cache memoire des apercus: rouvrir un fichier deja vu ne le retelecharge pas (borne a ~150 Mo).
const blobCache = new Map();
const BLOB_CACHE_MAX = 150 * 1024 * 1024;
const cacheKey = (url) => String(url).replace(/([?&])(token|profile|grant)=[^&]*/g, "$1");
export async function readProjectFile(url, { fetcher = fetch, headers = {}, fresh = false } = {}) {
  const key = cacheKey(url);
  const hit = !fresh && blobCache.get(key);
  if (hit) { blobCache.delete(key); blobCache.set(key, hit); return hit; }
  const response = await fetcher(url, { credentials: "include", headers });
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}).`);
  const blob = await response.blob();
  if (blob.size < 40 * 1024 * 1024) {
    blobCache.set(key, blob);
    let total = 0; for (const item of blobCache.values()) total += item.size;
    for (const [oldKey, item] of blobCache) { if (total <= BLOB_CACHE_MAX) break; blobCache.delete(oldKey); total -= item.size; }
  }
  return blob;
}
export function forgetProjectFile(url) { blobCache.delete(cacheKey(url)); }

export async function shareProjectFile(blob, filename, { writeFile, share }) {
  if (!filename || filename === "." || filename === ".." || /[/\\\x00-\x1f]/.test(filename)) throw new Error("Invalid file name.");
  if (blob.size > 120 * 1024 * 1024) throw new Error("Fichier trop volumineux pour le partage dans l’application.");
  const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = "";
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const file = await writeFile({ path: `shared-files/${filename}`, data: btoa(binary), recursive: true });
  if (!file?.uri) throw new Error("Enregistrement local impossible.");
  // Une photo ou vidéo partagée seule (sans titre) : iOS propose alors « Enregistrer l'image » en plus de Fichiers.
  const media = /\.(png|jpe?g|gif|webp|heic|mp4|mov|m4v)$/i.test(filename);
  try {
    await share(media ? { files: [file.uri], dialogTitle: "Enregistrer ou partager le fichier" } : { title: filename, files: [file.uri], dialogTitle: "Enregistrer ou partager le fichier" });
  } catch (error) {
    // Closing the share sheet is a choice, not a failure.
    if (/cancel/i.test(String(error?.message || error))) return;
    throw error;
  }
}
