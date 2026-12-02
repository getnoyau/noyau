// SPDX-License-Identifier: AGPL-3.0-only
// Versioned, profile-scoped image cache; API data and session tokens are never cached.
const THUMB_SIZE = 96;
const thumbKey = (src) => {
  const url = new URL(src, 'https://localhost');
  url.searchParams.delete('v');
  return `noyau-thumb:${url.pathname}${url.search}`;
};
// Sans le numero de version: apres une retouche du projet, l'ancien logo reste affiche le temps de charger le nouveau.
export function readProjectThumb(src, store = globalThis.localStorage) {
  try { return store?.getItem(thumbKey(src)) || null; } catch { return null; }
}
export async function saveProjectThumb(src, blob, { store = globalThis.localStorage, makeBitmap = globalThis.createImageBitmap, doc = globalThis.document } = {}) {
  if (!store || !makeBitmap || !doc) return;
  try {
    const bitmap = await makeBitmap(blob);
    const ratio = Math.min(1, THUMB_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = doc.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    store.setItem(thumbKey(src), canvas.toDataURL('image/png'));
  } catch { /* vignette optionnelle */ }
}
const inFlight = new Map();
const revalidated = new Set();
const announce = (src, blob) => globalThis.dispatchEvent?.(new CustomEvent('noyau:project-image', { detail: { src, blob } }));

// The cached copy shows at once; once per launch the server is asked again, since a logo found in the repository changes without its version.
function revalidate(src, url, saved, cache, { fetchImpl, thumb, onChange }) {
  if (revalidated.has(url.href)) return;
  revalidated.add(url.href);
  void (async () => {
    const response = await fetchImpl(src, { credentials: 'include', cache: 'no-cache' });
    if (response.status === 204 || response.status === 404) {
      await cache.delete(url.href);
      try { globalThis.localStorage?.removeItem(thumbKey(src)); } catch { /* storage unavailable */ }
      onChange(src, null);
      return;
    }
    if (!response.ok) return;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/') || await sameBytes(blob, saved)) return;
    await cache.put(url.href, new Response(blob, { headers: { 'Content-Type': blob.type } }));
    void thumb(src, blob);
    onChange(src, blob);
  })().catch(() => {});
}

async function sameBytes(a, b) {
  if (a.size !== b.size) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]).then((buffers) => buffers.map((buffer) => new Uint8Array(buffer)));
  return x.every((byte, index) => byte === y[index]);
}

// Tous les écrans montent leurs icônes en même temps: une seule requête par image.
export function cachedProjectImage(src, scope, options) {
  const key = `${scope}|${src}`;
  if (!inFlight.has(key)) inFlight.set(key, loadProjectImage(src, scope, options).finally(() => inFlight.delete(key)));
  return inFlight.get(key);
}

async function loadProjectImage(src, scope, { storage = globalThis.caches, fetchImpl = globalThis.fetch, thumb = saveProjectThumb, onChange = announce } = {}) {
  const url = new URL(src, globalThis.location?.origin || 'https://localhost');
  const cacheable = url.pathname.startsWith('/api/') && url.searchParams.has('v');
  let cache = null;
  if (cacheable && storage) {
    try { cache = await storage.open(`project-images:${scope}`); const saved = await cache.match(url.href); if (saved) { const blob = await saved.blob(); if (!readProjectThumb(src)) void thumb(src, blob); revalidate(src, url, blob, cache, { fetchImpl, thumb, onChange }); return blob; } } catch { /* storage unavailable */ }
  }
  const response = await fetchImpl(src, { credentials: 'include' });
  // 204 : le projet n'a pas de logo, l'icône par défaut s'affiche.
  if (response.status === 204 || response.status === 404) {
    // No logo any more: the thumbnail kept from an earlier launch must not stay on screen.
    try { globalThis.localStorage?.removeItem(thumbKey(src)); } catch { /* storage unavailable */ }
    throw Object.assign(new Error('Pas de logo'), { code: 'no-image' });
  }
  if (!response.ok) throw new Error('Image indisponible');
  const blob = await response.blob();
  void thumb(src, blob);
  if (cache && blob.type.startsWith('image/') && blob.size <= 2 * 1024 * 1024) {
    try { await cache.put(url.href, new Response(blob, { headers: { 'Content-Type': blob.type } })); if (cache.keys && cache.delete) { const keys = await cache.keys(); for (const key of keys.slice(0, Math.max(0, keys.length - 80))) await cache.delete(key); } } catch { /* storage full */ }
  }
  return blob;
}
