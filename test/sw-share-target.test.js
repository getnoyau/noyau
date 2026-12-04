// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

// Runs apps/web/public/sw.js against an in-memory Cache Storage to check the PWA share target.
async function worker() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return { put: async (key, response) => { store.set(String(key), await response.blob()); }, match: async (key) => store.get(String(key)), keys: async () => [...store.keys()] };
  };
  const listeners = {};
  const self = { location: { origin: "https://noyau.test" }, crypto: globalThis.crypto, addEventListener: (type, handler) => { listeners[type] = handler; } };
  const context = { self, caches: { open, keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) }, clients: {}, fetch: () => Promise.reject(new Error("offline")), Response, Request, URL, FormData, Blob, Date, Math, String, JSON, Promise };
  vm.runInNewContext(await fs.readFile("apps/web/public/sw.js", "utf8"), context);
  const fetch = (request) => new Promise((resolve) => {
    let answered = false;
    listeners.fetch({ request, respondWith: (promise) => { answered = true; resolve(promise); } });
    if (!answered) resolve(null);
  });
  return { fetch, stores, listeners };
}

test("the share target stores files and text, then opens the sheet", async () => {
  const { fetch, stores } = await worker();
  const form = new FormData();
  form.append("title", "Facture");
  form.append("text", "Voir ça");
  form.append("files", new Blob(["%PDF-1"], { type: "application/pdf" }), "facture.pdf");
  form.append("files", new Blob(["img"], { type: "image/png" }), "photo.png");
  const response = await fetch(new Request("https://noyau.test/share-target", { method: "POST", body: form }));
  assert.equal(response.status, 303);
  const id = new URL(response.headers.get("location"), "https://noyau.test").searchParams.get("share");
  assert.match(id, /^[a-f0-9]{32}$/);
  const inbox = stores.get("share-inbox");
  const manifest = JSON.parse(await inbox.get(`/share-inbox/${id}/manifest`).text());
  assert.equal(manifest.subject, "Facture");
  assert.equal(manifest.text, "Voir ça");
  assert.deepEqual(manifest.files.map((file) => [file.id, file.name, file.type]), [["f1", "facture.pdf", "application/pdf"], ["f2", "photo.png", "image/png"]]);
  assert.equal(await inbox.get(`/share-inbox/${id}/file/f1`).text(), "%PDF-1");
});

test("an empty share goes home and other POSTs are left to the network", async () => {
  const { fetch, stores } = await worker();
  const empty = await fetch(new Request("https://noyau.test/share-target", { method: "POST", body: new FormData() }));
  assert.equal(new URL(empty.headers.get("location"), "https://noyau.test").pathname, "/");
  assert.equal([...(stores.get("share-inbox")?.keys() || [])].length, 0);
  assert.equal(await fetch(new Request("https://noyau.test/api/uploads/file", { method: "POST", body: "x" })), null);
});

test("a cache purge keeps pending shares", async () => {
  const { listeners, stores } = await worker();
  stores.set("noyau-1", new Map());
  stores.set("share-inbox", new Map([["/share-inbox/a/manifest", new Blob(["{}"])]]));
  let done;
  listeners.message({ data: { type: "NOYAU_PURGE" }, source: null, waitUntil: (promise) => { done = promise; } });
  await done;
  assert.deepEqual([...stores.keys()], ["share-inbox"]);
});

test("both manifests declare the share target", async () => {
  const manifest = JSON.parse(await fs.readFile("apps/web/public/manifest.webmanifest", "utf8"));
  assert.equal(manifest.share_target.action, "/share-target");
  assert.equal(manifest.share_target.enctype, "multipart/form-data");
  assert.match(await fs.readFile("apps/server/routes/public-assets.js", "utf8"), /share_target: SHARE_TARGET/);
});
