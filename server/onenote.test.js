// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NotesService } from "./notes.js";
import { NoteFiles } from "./note-files.js";
import { OneNoteSync, oneNoteSecretKey, pageHtml } from "./onenote.js";

const CLIENT = "11111111-2222-3333-4444-555555555555";

// Faux Microsoft : jetons, carnets, pages (avec pagination) et écritures.
function fakeMicrosoft() {
  const calls = [];
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 10, 26, 9, 0, clock += 1)).toISOString();
  const pages = new Map([
    ["p-1", { id: "p-1", title: "Compte rendu Orbit", createdDateTime: "2026-11-20T09:00:00Z", lastModifiedDateTime: stamp(), html: "<html><head><title>Compte rendu Orbit</title></head><body><div><p>Présents : <b>Sam</b>, Léa</p></div></body></html>" }],
    ["p-2", { id: "p-2", title: "Idées", createdDateTime: "2026-11-21T09:00:00Z", lastModifiedDateTime: stamp(), html: "<html><body><ul><li data-tag=\"to-do\">Relire</li></ul></body></html>" }],
  ]);
  let refreshCount = 0;
  const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data), headers: { get: () => null } });
  // Corps multipart de Graph : parties nommées, texte décodé en latin1 pour garder les octets.
  const multipart = (init) => {
    const boundary = /boundary=(\S+)/.exec(init.headers?.["Content-Type"] || "")?.[1];
    if (!boundary) return null;
    const raw = Buffer.from(init.body).toString("latin1");
    assert.ok(raw.endsWith(`--${boundary}--\r\n`), "fin de corps multipart");
    return Object.fromEntries(raw.split(`--${boundary}`).slice(1, -1).map((chunk) => {
      const [head, ...rest] = chunk.replace(/^\r\n/, "").split("\r\n\r\n");
      return [/name="([^"]+)"/.exec(head)[1], { type: /Content-Type: (.+)/.exec(head)[1].trim(), data: Buffer.from(rest.join("\r\n\r\n").replace(/\r\n$/, ""), "latin1") }];
    }));
  };
  const fetch = async (url, init = {}) => {
    const parts = multipart(init);
    if (parts) init = { ...init, body: (parts.Presentation || parts.Commands).data.toString("utf8"), parts };
    calls.push({ url, method: init.method || "GET", body: init.body ? String(init.body) : "", auth: init.headers?.Authorization || "" });
    if (url.includes("/oauth2/v2.0/token")) {
      const body = new URLSearchParams(String(init.body));
      if (body.get("grant_type") === "authorization_code" && body.get("code") === "bon-code" && body.get("code_verifier")) return json({ access_token: "acc-1", refresh_token: "ref-1", expires_in: 3600 });
      if (body.get("grant_type") === "refresh_token" && body.get("refresh_token").startsWith("ref-")) { refreshCount += 1; return json({ access_token: `acc-r${refreshCount}`, refresh_token: `ref-r${refreshCount}`, expires_in: 3600 }); }
      return json({ error: "invalid_grant", error_description: "AADSTS70000: code expiré" }, 400);
    }
    const target = url.replace("https://graph.microsoft.com/v1.0", "");
    if (target.startsWith("/me?")) return json({ displayName: "Alex", mail: "alex@example.org" });
    if (target.startsWith("/me/onenote/notebooks")) return json({ value: [{ id: "nb-1", displayName: "Travail", sections: [{ id: "s-1", displayName: "Réunions" }], sectionGroups: [{ id: "g", displayName: "Archives", sections: [{ id: "s-2", displayName: "2025" }] }] }] });
    if (/^\/me\/onenote\/sections\/s-1\?/.test(target)) return json({ id: "s-1", displayName: "Réunions", parentNotebook: { displayName: "Travail" } });
    if (/^\/me\/onenote\/sections\/s-1\/pages\?\$/.test(target) && init.method !== "POST") {
      const list = [...pages.values()].map(({ html, ...page }) => page);
      return json({ value: list.slice(0, 1), "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/onenote/sections/s-1/pages?skip=1" });
    }
    if (target === "/me/onenote/sections/s-1/pages?skip=1") return json({ value: [...pages.values()].slice(1).map(({ html, ...page }) => page) });
    if (target === "/me/onenote/sections/s-1/pages" && init.method === "POST") {
      const id = `p-${pages.size + 1}`;
      const page = { id, title: /<title>(.*?)<\/title>/.exec(init.body)[1], createdDateTime: stamp(), lastModifiedDateTime: stamp(), html: init.body, parts: init.parts || null };
      pages.set(id, page);
      return json({ id, lastModifiedDateTime: page.lastModifiedDateTime }, 201);
    }
    const content = /^\/me\/onenote\/pages\/([^/?]+)\/content$/.exec(target);
    if (content && init.method === "PATCH") { const page = pages.get(content[1]); page.lastModifiedDateTime = stamp(); page.patched = JSON.parse(init.body); page.patchedParts = init.parts || null; return { ok: true, status: 204, json: async () => null, headers: { get: () => null } }; }
    if (content) return { ok: true, status: 200, text: async () => pages.get(content[1]).html, headers: { get: () => null } };
    if (target === "/me/onenote/resources/r-img/$value") return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71, 1, 2, 3]).buffer, headers: { get: () => null } };
    if (target === "/me/onenote/resources/r-pdf/$value") return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("%PDF-1.4 devis").buffer.slice(0), headers: { get: () => null } };
    const meta = /^\/me\/onenote\/pages\/([^/?]+)\?/.exec(target);
    if (meta) return json({ lastModifiedDateTime: pages.get(meta[1]).lastModifiedDateTime });
    return json({ error: { message: `introuvable ${target}` } }, 404);
  };
  return { fetch, calls, pages, touch: (id, html) => { const page = pages.get(id); page.html = html; page.lastModifiedDateTime = stamp(); } };
}

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-onenote-"));
  let clock = Date.UTC(2026, 10, 26, 9);
  const now = () => (clock += 1000);
  const notes = new NotesService({ dir, now });
  await notes.load();
  const ms = fakeMicrosoft();
  const files = new NoteFiles({ dir, notes, now });
  await files.load();
  const sync = new OneNoteSync({ dir, notes, files, secretKey: oneNoteSecretKey("maitre-test"), fetch: ms.fetch, now, log: { error() {}, warn() {} } });
  await sync.load();
  return { dir, notes, ms, sync, files, advance: (ms2) => { clock += ms2; } };
}

async function connect(sync) {
  await sync.configure("p-alex", { clientId: CLIENT, tenant: "common" });
  const url = new URL(sync.authorizeUrl("p-alex", "https://noyau.exemple/api/oauth/onenote/callback"));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("scope"), /Notes\.ReadWrite/);
  return sync.callback({ state: url.searchParams.get("state"), code: "bon-code" });
}

test("configure validates ids and the OAuth state is single use", async () => {
  const { sync } = await setup();
  await assert.rejects(sync.configure("p-alex", { clientId: "pas-un-guid" }), /GUID/);
  await assert.rejects(sync.configure("p-alex", { clientId: CLIENT, tenant: "x y" }), /Locataire/);
  assert.throws(() => sync.authorizeUrl("p-sam", "https://h/cb"), /identifiant de l'application/);
  assert.equal(await connect(sync), "p-alex");
  await assert.rejects(sync.callback({ state: "inconnu", code: "bon-code" }), /expirée/);
  const status = sync.status("p-alex");
  assert.equal(status.connected, true);
  assert.deepEqual(status.account, { name: "Alex", email: "alex@example.org" });
  assert.equal(status.token, undefined);
});

test("tokens are sealed on disk and refreshed after expiry", async () => {
  const { sync, dir, ms, advance } = await setup();
  await connect(sync);
  const disk = await fs.readFile(path.join(dir, "onenote-sync.json"), "utf8");
  assert.doesNotMatch(disk, /ref-1|acc-1/, "aucun jeton en clair sur le disque");
  advance(2 * 3600_000);
  await sync.tree("p-alex");
  assert.ok(ms.calls.some((call) => call.url.includes("/token") && call.body.includes("grant_type=refresh_token")));
  assert.doesNotMatch(await fs.readFile(path.join(dir, "onenote-sync.json"), "utf8"), /ref-r1/);
  const tree = await sync.tree("p-alex");
  assert.deepEqual(tree[0].sections.map((section) => section.name), ["Réunions", "Archives › 2025"]);
});

test("pull imports pages, re-sync only refetches changed pages, local edits are kept", async () => {
  const { sync, notes, ms } = await setup();
  await connect(sync);
  const link = await sync.addLink("p-alex", { sectionId: "s-1" });
  const first = await sync.sync("p-alex", link.id);
  assert.equal(first.created, 2);
  const list = notes.list("p-alex").notes;
  const report = list.find((note) => note.title === "Compte rendu Orbit");
  assert.equal(report.origin, "onenote");
  assert.equal(notes.get("p-alex", report.id).body, "Présents : **Sam**, Léa");
  assert.equal(notes.get("p-alex", list.find((note) => note.title === "Idées").id).body, "- [ ] Relire");

  const before = ms.calls.filter((call) => call.url.endsWith("/content")).length;
  const second = await sync.sync("p-alex", link.id);
  assert.equal(second.created + second.updated, 0);
  assert.equal(ms.calls.filter((call) => call.url.endsWith("/content")).length, before, "rien de relu");

  ms.touch("p-1", "<html><body><p>Présents : Sam, Léa, Alex</p></body></html>");
  assert.equal((await sync.sync("p-alex", link.id)).updated, 1);
  assert.equal(notes.get("p-alex", report.id).body, "Présents : Sam, Léa, Alex");

  await notes.update("p-alex", report.id, { body: "Corrigé dans Noyau" });
  ms.touch("p-1", "<html><body><p>Corrigé dans OneNote</p></body></html>");
  const conflict = await sync.sync("p-alex", link.id);
  assert.deepEqual(conflict.conflicts.map((entry) => entry.title), ["Compte rendu Orbit"]);
  assert.equal(notes.get("p-alex", report.id).body, "Corrigé dans Noyau");
  assert.equal(sync.status("p-alex").links[0].lastResult.conflicts, 1);
});

test("pull downloads page images and attachments into Noyau files; missing ones keep a marker", async () => {
  const { sync, notes, ms, files } = await setup();
  await connect(sync);
  const resource = (id) => `https://graph.microsoft.com/v1.0/me/onenote/resources/${id}/$value`;
  ms.touch("p-2", `<html><body><p>Schéma :</p><img alt="Plan Orbit" src="${resource("r-img")}" data-src-type="image/png"/><object data-attachment="devis.pdf" type="application/pdf" data="${resource("r-pdf")}"></object><img src="${resource("r-absent")}"/></body></html>`);
  const link = await sync.addLink("p-alex", { sectionId: "s-1" });
  await sync.sync("p-alex", link.id);
  const idea = notes.list("p-alex").notes.find((note) => note.title === "Idées");
  const body = notes.get("p-alex", idea.id).body;
  assert.match(body, /!\[Plan Orbit\]\(\/api\/notes\/files\/[0-9a-f]{32}\/image\.png\)/);
  assert.match(body, /\[devis\.pdf\]\(\/api\/notes\/files\/[0-9a-f]{32}\/devis\.pdf\)/);
  assert.match(body, /\[image\]/, "ressource introuvable : repère texte");
  const id = /files\/([0-9a-f]{32})\/image/.exec(body)[1];
  assert.deepEqual([...(await files.read("p-alex", id))], [137, 80, 78, 71, 1, 2, 3]);
  assert.equal(await files.read("p-sam", id), null, "note privée : fichier invisible pour un autre profil");
});

test("push publishes Noyau notes as pages and updates only the Noyau block", async () => {
  const { sync, notes, ms } = await setup();
  await connect(sync);
  const link = await sync.addLink("p-alex", { sectionId: "s-1", push: true });
  const created = await notes.create("p-alex", { notebookId: link.noyauNotebookId, title: "Plan <Atlas>", body: "# Étapes\n- [x] Cadrer\n- **Livrer**" });
  const first = await sync.sync("p-alex", link.id);
  assert.equal(first.pushed, 1);
  const page = [...ms.pages.values()].find((item) => item.title === "Plan &lt;Atlas>");
  assert.ok(page, "page créée avec un titre échappé");
  assert.match(page.html, /<div data-id="noyau-body"><h1>Étapes<\/h1>\n<ul>\n<li data-tag="to-do:completed">Cadrer<\/li>\n<li><b>Livrer<\/b><\/li>/);
  assert.equal(notes.notes.get(created.id).source.remote.pageId, page.id);

  assert.equal((await sync.sync("p-alex", link.id)).pushed, 0, "ni renvoyée ni relue");
  assert.equal(notes.list("p-alex").total, 3, "la page publiée n'est pas réimportée en double");

  await notes.update("p-alex", created.id, { body: "Nouveau texte" });
  assert.equal((await sync.sync("p-alex", link.id)).pushed, 1);
  assert.deepEqual(page.patched.map((change) => change.target), ["title", "#noyau-body"]);
  assert.match(page.patched[1].content, /<p>Nouveau texte<\/p>/);

  const pulledFromOneNote = notes.list("p-alex").notes.find((note) => note.title === "Idées");
  await notes.update("p-alex", pulledFromOneNote.id, { body: "modifiée" });
  assert.equal((await sync.sync("p-alex", link.id)).pushed, 0, "une page née dans OneNote n'est pas réécrite");
});

test("push sends note images and attachments as multipart parts, within Graph limits", async () => {
  const { sync, notes, ms, files } = await setup();
  await connect(sync);
  const link = await sync.addLink("p-alex", { sectionId: "s-1", push: true });
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
  const image = await files.put(png);
  const pdf = await files.put(Buffer.from("%PDF-1.4 devis Orbit"));
  const big = await files.put(Buffer.alloc(4 * 1024 * 1024, 1));
  const body = `Maquette ![Écran](/api/notes/files/${image}/ecran.png)\nDevis : [Devis Orbit](/api/notes/files/${pdf}/Devis%20Orbit.pdf)\nTrop lourd ![Scan](/api/notes/files/${big}/scan.png)\nEncore ![Écran](/api/notes/files/${image}/ecran.png)`;
  const created = await notes.create("p-alex", { notebookId: link.noyauNotebookId, title: "Croquis Orbit", body });
  assert.equal((await sync.sync("p-alex", link.id)).pushed, 1);
  const page = [...ms.pages.values()].find((item) => item.title === "Croquis Orbit");
  assert.deepEqual(Object.keys(page.parts), ["Presentation", "fichier1", "fichier2"], "un fichier envoyé une fois, le trop lourd écarté");
  assert.deepEqual(page.parts.fichier1.data, png);
  assert.equal(page.parts.fichier1.type, "image/png");
  assert.equal(page.parts.fichier2.type, "application/pdf");
  assert.match(page.html, /Maquette <img src="name:fichier1" alt="Écran"\/>/);
  assert.match(page.html, /<object data-attachment="Devis Orbit\.pdf" data="name:fichier2" type="application\/pdf"\/>/);
  assert.match(page.html, /Trop lourd \[image : Scan\]/);
  assert.equal((page.html.match(/name:fichier1/g) || []).length, 2);

  await notes.update("p-alex", created.id, { body: `Mise à jour ![Écran](/api/notes/files/${image}/ecran.png)` });
  assert.equal((await sync.sync("p-alex", link.id)).pushed, 1);
  assert.deepEqual(Object.keys(page.patchedParts), ["Commands", "fichier1"]);
  assert.match(page.patched[1].content, /<p>Mise à jour <img src="name:fichier1" alt="Écran"\/><\/p>/);

  await notes.update("p-alex", created.id, { body: "Sans fichier" });
  await sync.sync("p-alex", link.id);
  assert.equal(page.patchedParts, null, "sans fichier : simple JSON");
});

test("invalid refresh disconnects cleanly; tick honours auto and interval", async () => {
  const { sync, advance } = await setup();
  await connect(sync);
  const link = await sync.addLink("p-alex", { sectionId: "s-1" });
  assert.equal(await sync.tick(), 1);
  assert.equal(await sync.tick(), 0, "pas avant une heure");
  advance(61 * 60_000);
  await sync.updateLink("p-alex", link.id, { auto: false });
  assert.equal(await sync.tick(), 0);
  const state = sync.state("p-alex");
  state.token = (await import("./vault.js")).seal(oneNoteSecretKey("maitre-test"), { refresh: "faux" });
  sync.tokens.clear();
  await assert.rejects(sync.tree("p-alex"), /AADSTS70000/);
  assert.equal(sync.status("p-alex").connected, false);
  assert.match(sync.status("p-alex").lastError, /reconnectez/);
});

test("pageHtml escapes the title and wraps the body in the Noyau block", () => {
  const html = pageHtml("A & <b>", "Texte <script>");
  assert.match(html, /<title>A &amp; &lt;b><\/title>/);
  assert.match(html, /<div data-id="noyau-body"><p>Texte &lt;script&gt;<\/p><\/div>/);
});
