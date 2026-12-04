// SPDX-License-Identifier: AGPL-3.0-only
const CACHE_PREFIX = "noyau-v2-";
const LEGACY_CACHE_PREFIX = "noyau-";
const NAVIGATION = "/__noyau-shell";
const SHELL = ["/boot-fallback.js", "/offline.html", "/offline.js", "/manifest.webmanifest", "/icon.svg", "/favicon-32.png", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png"];

// Chaque mise en cache lisait la version sur le reseau: une lecture par minute suffit.
let knownVersion = null;
let knownVersionAt = 0;
async function currentVersion(fresh = false) {
  if (!fresh && knownVersion && Date.now() - knownVersionAt < 60_000) return knownVersion;
  try {
    const response = await fetch("/version.json", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      knownVersion = data.release || data.build || data.version || "dev";
      knownVersionAt = Date.now();
      return knownVersion;
    }
  } catch { /* hors ligne: on garde le cache existant */ }
  return null;
}

async function cacheName(fresh = false) {
  const version = await currentVersion(fresh);
  if (version) return `${CACHE_PREFIX}${version}`;
  const keys = await caches.keys();
  return keys.find((key) => key.startsWith(CACHE_PREFIX)) || `${CACHE_PREFIX}unknown`;
}

async function dropOtherCaches(keep) {
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => key.startsWith(LEGACY_CACHE_PREFIX) && key !== keep).map((key) => caches.delete(key)));
}

async function purgeAll() {
  const keys = await caches.keys();
  // Pending shares are the founder's files, not cache: a purge must not lose them.
  await Promise.all(keys.filter((key) => key !== "share-inbox").map((key) => caches.delete(key)));
}

async function openCache() {
  return caches.open(await cacheName());
}

const HASHED_ASSET = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/;

// Only the static public entry point becomes the offline shell, fetched without account credentials.
async function storeShell(cache) {
  try {
    const response = await fetch("/index.html", { cache: "no-store", credentials: "omit" });
    if (!response.ok || response.redirected || !(response.headers.get("content-type") || "").includes("text/html")) return false;
    const html = await response.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+)"/g)].map((match) => match[1]).filter((asset) => HASHED_ASSET.test(asset));
    if (assets.length) await cache.addAll(assets).catch(() => {});
    await cache.put(NAVIGATION, response);
    return true;
  } catch { return false; }
}

// sw.js does not change between builds, so install alone would keep the first shell forever: refresh it once per version.
let shellCache = null;
let shellRefresh = null;
function refreshShell() {
  shellRefresh ||= (async () => {
    // Fresh read: a build deployed within the last minute must not leave the previous shell for offline launches.
    const name = await cacheName(true);
    // The page purges noyau-* caches before an update reload: a remembered name alone does not prove the shell is still stored.
    if (name === shellCache && await caches.has(name) && await (await caches.open(name)).match(NAVIGATION)) return;
    const cache = await caches.open(name);
    if (!(await cache.match(NAVIGATION)) && !(await storeShell(cache))) return;
    shellCache = name;
    await dropOtherCaches(name);
  })().catch(() => {}).finally(() => { shellRefresh = null; });
  return shellRefresh;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const name = await cacheName();
    const cache = await caches.open(name);
    await cache.addAll(SHELL).catch(() => {});
    if (await storeShell(cache)) shellCache = name;
    await dropOtherCaches(name);
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const name = await cacheName();
    await dropOtherCaches(name);
    // An earlier worker may have left an older build's shell: store the current one before taking over the pages.
    await refreshShell();
    await self.clients.claim();
    const windows = await clients.matchAll({ includeUncontrolled: true });
    windows.forEach((client) => client.postMessage({ type: "NOYAU_UPDATE", version: name.slice(CACHE_PREFIX.length) }));
  })());
});

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type === "NOYAU_PURGE") {
    event.waitUntil(purgeAll().then(() => event.source?.postMessage({ type: "NOYAU_PURGED" })));
    return;
  }
  if (type === "NOYAU_SKIP_WAITING") self.skipWaiting();
});

function cacheCopy(request, response) {
  if (!response.ok || response.redirected || response.type === "opaque") return;
  // Un asset absent renvoyait le shell HTML: ne jamais le mettre en cache sous l'URL d'un JS/CSS.
  if ((response.headers.get("content-type") || "").includes("text/html")) return;
  const copy = response.clone();
  openCache().then((cache) => cache.put(request, copy)).catch(() => {});
}

// PWA share target: the shared files wait in Cache Storage on this device until an agent is picked (apps/web/src/share-inbox.js).
const SHARE_CACHE = "share-inbox";
const SHARE_MAX_FILES = 20;
const SHARE_MAX_FILE_BYTES = 500 * 1024 * 1024;

async function receiveShare(request) {
  try {
    const form = await request.formData();
    const id = (self.crypto?.randomUUID?.() || `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/-/g, "");
    const cache = await caches.open(SHARE_CACHE);
    const files = [];
    let index = 0;
    for (const value of form.getAll("files")) {
      if (typeof value === "string" || !value) continue;
      index += 1;
      const entry = { id: `f${index}`, name: value.name || "", type: value.type || "", size: value.size };
      if (index > SHARE_MAX_FILES) { files.push(entry); continue; }
      if (value.size > SHARE_MAX_FILE_BYTES) entry.tooLarge = true;
      else await cache.put(`/share-inbox/${id}/file/${entry.id}`, new Response(value, { headers: { "content-type": value.type || "application/octet-stream" } }));
      files.push(entry);
    }
    const text = String(form.get("text") || ""), url = String(form.get("url") || ""), subject = String(form.get("title") || "");
    if (!files.length && !text.trim() && !url.trim()) return Response.redirect(new URL("/", self.location.origin).href, 303);
    const manifest = { id, createdAt: Date.now(), subject, text, url, files };
    await cache.put(`/share-inbox/${id}/manifest`, new Response(JSON.stringify(manifest), { headers: { "content-type": "application/json" } }));
    return Response.redirect(new URL(`/?share=${id}`, self.location.origin).href, 303);
  } catch {
    return Response.redirect(new URL("/?share=unavailable", self.location.origin).href, 303);
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && url.origin === self.location.origin && url.pathname === "/share-target") {
    event.respondWith(receiveShare(event.request));
    return;
  }
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // /api/ et /version.json ne doivent jamais etre servis depuis le cache.
  if (url.pathname.startsWith("/api/") || url.pathname === "/version.json") return;
  // Plugin frame pages written by the app (plugin-views.jsx); the stored response carries the sandbox CSP.
  if (url.pathname.startsWith("/plugin-frame/local/")) {
    event.respondWith(caches.open("plugin-frames").then((cache) => cache.match(url.pathname)).then((cached) => cached || new Response("", {
      status: 404,
      headers: { "Content-Security-Policy": "sandbox; default-src 'none'", "Content-Type": "text/plain" },
    })));
    return;
  }

  // Navigation: reseau d'abord, cache seulement en repli (un shell perime bloque l'app).
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) event.waitUntil?.(refreshShell());
          return response;
        })
        .catch(() => caches.match(NAVIGATION).then((cached) => cached || caches.match("/offline.html")).then((cached) => cached || Response.error())),
    );
    return;
  }

  // Assets hashes: immuables, cache d'abord.
  if (!url.search && HASHED_ASSET.test(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        cacheCopy(event.request, response);
        return response;
      })),
    );
    return;
  }

  // Only explicitly public shell resources may be cached.
  // Other responses can be account-specific, even outside /api/.
  if (SHELL.includes(url.pathname) && !url.search) {
    event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
  }

});

self.addEventListener("push", (event) => {
  const payload = event.data?.json() || {};
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title || "Noyau", {
        body: payload.body || "Nouvelle activité.",
        icon: payload.icon || "/icon-192.png",
        badge: "/icon-192.png",
        tag: payload.tag || "noyau",
        actions: Array.isArray(payload.actions) ? payload.actions.slice(0, 2) : [],
        // A question stays until answered and buzzes twice; a finished turn buzzes once and can fade away.
        requireInteraction: payload.kind === "waiting",
        vibrate: payload.kind === "waiting" ? [90, 70, 90, 70, 180] : payload.kind === "done" ? [140] : undefined,
        data: { url: payload.url || "/", replyUrl: payload.replyUrl || payload.url || "/", sessionId: payload.sessionId || null },
      }),
      "setAppBadge" in self.navigator ? self.navigator.setAppBadge(1) : Promise.resolve(),
    ]),
  );
});

// iOS relance l'app sur sa derniere URL et ignore la destination: on depose la cible,
// l'app la lit a son demarrage et ouvre la bonne conversation.
async function rememberNavigation(url) {
  try {
    const cache = await caches.open("pending-navigation");
    await cache.put("/pending", new Response(JSON.stringify({ url, at: Date.now() }), { headers: { "Content-Type": "application/json" } }));
  } catch { /* sans cache, on compte sur la navigation directe */ }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if ("clearAppBadge" in self.navigator) self.navigator.clearAppBadge();
  const destination = event.action === "reply" ? event.notification.data?.replyUrl : event.notification.data?.url;
  const target = new URL(destination || "/", self.location.origin).href;
  event.waitUntil(
    rememberNavigation(target).then(() => clients.matchAll({ type: "window", includeUncontrolled: true })).then((windows) => {
      const existing = windows.find((client) => client.url === target || client.url.startsWith(self.location.origin));
      if (!existing) return clients.openWindow(target);
      // La fenetre ouverte doit atterrir sur la conversation visee, pas rester sur l'ecran courant.
      // iOS ignore client.navigate en mode application: on passe la destination a l'app elle-meme.
      return existing.focus().then((client) => {
        (client || existing).postMessage({ type: "NOYAU_NAVIGATE", url: target });
        return (client || existing).navigate?.(target)?.catch?.(() => {});
      });
    }),
  );
});
