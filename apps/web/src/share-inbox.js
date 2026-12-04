// SPDX-License-Identifier: AGPL-3.0-only
// Where shared files wait until the founder picks an agent: the app's own storage on Android/iOS
// (NoyauShare plugin), Cache Storage for the PWA share target (apps/web/public/sw.js). Nothing leaves the device before "Send".
import { Capacitor, registerPlugin } from "@capacitor/core";
import { pendingShares } from "./share-intake.js";

const NoyauShare = registerPlugin("NoyauShare");
export const WEB_SHARE_CACHE = "share-inbox";
const CHUNK = 2 * 1024 * 1024;

const native = () => {
  try { return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("NoyauShare"); } catch { return false; }
};

function decode(base64) {
  const binary = atob(base64 || "");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function webCache() {
  return typeof caches === "undefined" ? null : caches.open(WEB_SHARE_CACHE);
}

async function webList() {
  const cache = await webCache().catch(() => null);
  if (!cache) return [];
  const manifests = (await cache.keys()).filter((request) => new URL(request.url).pathname.endsWith("/manifest"));
  return Promise.all(manifests.map((request) => cache.match(request).then((response) => response?.json()).catch(() => null)));
}

export async function listShares() {
  const raw = native() ? (await NoyauShare.getPending().catch(() => ({ shares: [] }))).shares || [] : await webList();
  return pendingShares(raw);
}

// Native files cross the bridge in 2 MB base64 chunks: a 100 MB video never sits in one JS string.
export async function readShareFile(share, file) {
  if (native()) {
    const parts = [];
    for (let offset = 0; ; offset += CHUNK) {
      const chunk = await NoyauShare.readChunk({ shareId: share.id, fileId: file.id, offset, length: CHUNK });
      if (chunk.data) parts.push(decode(chunk.data));
      if (chunk.eof || !chunk.data) break;
    }
    return new Blob(parts, { type: file.type || "application/octet-stream" });
  }
  const response = await (await webCache())?.match(`/share-inbox/${share.id}/file/${file.id}`);
  if (!response) throw new Error("missing");
  return response.blob();
}

export async function discardShare(share) {
  if (native()) return NoyauShare.clear({ shareId: share.id }).catch(() => {});
  const cache = await webCache().catch(() => null);
  if (!cache) return undefined;
  const prefix = `/share-inbox/${share.id}/`;
  await Promise.all((await cache.keys()).filter((request) => new URL(request.url).pathname.startsWith(prefix)).map((request) => cache.delete(request)));
  return undefined;
}

// New share while the app is open (Android intent, iOS extension returning to the app).
export function watchShares(callback) {
  const handles = [];
  if (native()) handles.push(NoyauShare.addListener("shareReceived", callback));
  const visible = () => { if (document.visibilityState === "visible") callback(); };
  document.addEventListener("visibilitychange", visible);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    for (const handle of handles) Promise.resolve(handle).then((value) => value?.remove?.()).catch(() => {});
  };
}
