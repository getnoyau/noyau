// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { NotesView } from "../apps/web/src/notes.jsx";
import { NotificationBell, setPushState } from "../apps/web/src/notification-center.jsx";
import { NotificationToasts } from "../apps/web/src/notification-toasts.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";

const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
document.body.style.margin = "0";

const ME = "p-alex";
const now = Date.parse("2026-11-26T09:30:00Z");
const min = 60_000;
const profiles = [{ id: ME, name: "Alex" }, { id: "p-sam", name: "Sam" }, { id: "p-lea", name: "Léa" }];
let notebooks = [
  { id: "nb-me", name: "Mes notes", personal: true, color: "slate", ownerId: ME, projectId: null, sharing: { mode: "private", users: [] } },
  { id: "nb-team", name: "Équipe", color: "blue", ownerId: ME, projectId: null, sharing: { mode: "everyone", access: "write", users: [] } },
  { id: "nb-sam", name: "Veille", color: "green", ownerId: "p-sam", projectId: null, sharing: { mode: "users", users: [{ id: ME, access: "read" }] } },
  { id: "nb-atlas", name: "Atlas", color: "violet", ownerId: ME, projectId: "proj-atlas", sharing: { mode: "private", users: [] } },
];
const base = { folder: "", tags: [], pinnedBy: [], sharing: { mode: "private", users: [] }, trashedAt: null, via: null };
let notes = [
  { ...base, id: "n-1", notebookId: "nb-atlas", projectId: "proj-atlas", title: "Plan de lancement Atlas", ownerId: ME, updatedBy: ME, createdAt: now - 3 * 86_400_000, updatedAt: now - 12 * min, tags: ["lancement", "roadmap"], pinnedBy: [ME], folder: "Produit",
    body: "## Objectifs\n\n- [x] Figer le périmètre de la v1\n- [ ] Relire la page tarifs\n- [ ] Préparer l'annonce\n\nSuivi dans [Revue API Atlas](?session=s-1) et [*K2F4 Corriger l'export CSV](?todo=t-1).\n\n> Lancement visé : semaine 49.\n\n| Étape | Responsable |\n| --- | --- |\n| Bêta | Alex |\n| Annonce | Léa |\n\nVoir aussi [Compte rendu du 24](?note=n-2)." },
  { ...base, id: "n-2", notebookId: "nb-team", title: "Compte rendu du 24 novembre", ownerId: "p-lea", updatedBy: "p-lea", createdAt: now - 2 * 86_400_000, updatedAt: now - 26 * 3_600_000, tags: ["réunion"], folder: "Réunions/2026",
    body: "Présents : Alex, Léa, Sam.\n\n1. Bêta ouverte lundi.\n2. Retours clients regroupés dans [Plan de lancement Atlas](?note=n-1).\n\nProchaine réunion jeudi." },
  { ...base, id: "n-3", notebookId: "nb-me", title: "Idées en vrac", ownerId: ME, updatedBy: ME, createdAt: now - 6 * 86_400_000, updatedAt: now - 3 * 86_400_000, tags: ["idées"], body: "- Mode hors ligne pour la liste de courses\n- Raccourci pour dupliquer une tâche\n- Thème sépia ?" },
  { ...base, id: "n-4", notebookId: "nb-sam", title: "Lectures de la semaine", ownerId: "p-sam", updatedBy: "p-sam", createdAt: now - 9 * 86_400_000, updatedAt: now - 5 * 86_400_000, tags: ["veille"], body: "Trois articles sur la synchronisation hors ligne et les CRDT.\n\n```js\nconst merged = merge(local, remote);\n```" },
  { ...base, id: "n-5", notebookId: "nb-atlas", projectId: "proj-atlas", title: "Notes de l'agent", ownerId: ME, updatedBy: ME, via: "Agent · Atlas", createdAt: now - 40 * min, updatedAt: now - 40 * min, tags: ["api"], folder: "Produit/API", body: "Les routes `/v2/export` renvoient maintenant du CSV en flux." },
  { ...base, id: "n-6", notebookId: "nb-me", title: "Brouillon supprimé", ownerId: ME, updatedBy: ME, createdAt: now - 8 * 86_400_000, updatedAt: now - 7 * 86_400_000, trashedAt: now - 2 * 86_400_000, body: "À jeter." },
];
// ?files=1 : imported note with image and attachment (served by page.route in the test).
if (params.has("files")) notes.unshift({ ...base, id: "n-7", notebookId: "nb-me", title: "Croquis Orbit", ownerId: ME, updatedBy: ME, createdAt: now - 20 * min, updatedAt: now - 20 * min, tags: ["design"], origin: "obsidian",
  body: `Première maquette de l'écran d'accueil.\n\n![Maquette Orbit](/api/notes/files/${"a".repeat(32)}/maquette.png)\n\nDevis joint : [Devis Orbit.pdf](/api/notes/files/${"b".repeat(32)}/Devis%20Orbit.pdf)\n\n![Ancien schéma](/api/notes/files/${"c".repeat(32)}/schema.png)` });
const sessions = [{ id: "s-1", name: "Revue API Atlas", project: { name: "Atlas" } }, { id: "s-2", name: "Refonte des réglages", project: { name: "Orbit" } }];
const todos = [{ id: "t-1", text: "Corriger l'export CSV", status: "todo", ref: "*K2F4" }, { id: "t-2", text: "Relire la page tarifs", status: "todo", ref: "*P8Q1" }];
const projects = [{ id: "proj-atlas", name: "Atlas" }, { id: "proj-orbit", name: "Orbit" }];

const level = (notebook) => (notebook.ownerId === ME ? "owner" : notebook.sharing.mode === "everyone" ? notebook.sharing.access : notebook.sharing.users.find((user) => user.id === ME)?.access || null);
const noteAccess = (note) => (note.ownerId === ME ? "owner" : level(notebooks.find((nb) => nb.id === note.notebookId)) || "read");
const snippet = (body) => body.replace(/```[\s\S]*?```/g, " ").replace(/!\[([^\]]*)\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "").replace(/[*_`~|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
const remindAt = (id) => reminders.filter((item) => item.target.kind === "note" && item.target.id === id).reduce((best, item) => (best === null || item.at < best ? item.at : best), null);
// Text extracted from attached PDFs (server side: note-files.js), for search.
const pdfTexts = { ["b".repeat(32)]: { name: "Devis Orbit.pdf", text: "Devis Orbit n° 4521. Montant total : 1 200 euros, échéance au 15 janvier." } };
const pdfMatch = (note, text) => {
  if (!text || `${note.title} ${note.body}`.toLowerCase().includes(text)) return null;
  const file = Object.entries(pdfTexts).find(([id, entry]) => note.body.includes(`/api/notes/files/${id}/`) && entry.text.toLowerCase().includes(text))?.[1];
  return file ? { matchFile: file.name, snippet: file.text } : null;
};
const summary = (note) => ({ ...note, remindAt: remindAt(note.id), body: undefined, snippet: snippet(note.body), pinned: note.pinnedBy.includes(ME), shared: note.sharing.mode !== "private", access: noteAccess(note) });
const view = (note) => ({ ...summary(note), body: note.body, backlinks: notes.filter((other) => !other.trashedAt && other.body.includes(`?note=${note.id})`)).map((other) => ({ id: other.id, title: other.title })) });
const fail = (status, message, body = {}) => Object.assign(new Error(message), { status, body: { error: message, ...body } });
window.apiCalls = [];
window.openedSessions = [];
window.conflictOnce = false;
let clock = now;
const hour = 3_600_000;
// Day after tomorrow 10 am: always after « demain matin » (9 am), whatever the test time (now + 26 h came first between midnight and 7 am).
const dayAfterTomorrowAt10 = new Date(new Date().setHours(10, 0, 0, 0) + 2 * 24 * hour).getTime();
let reminders = [{ id: "rem-1", target: { kind: "todo", id: "t-2" }, title: "", label: "Relire la page tarifs", at: dayAfterTomorrowAt10, repeat: "weekdays" }];
let feedItems = [
  { id: "ntf-1", kind: "reminder", title: "Compte rendu du 24 novembre", body: "Équipe", url: "/?view=notes&note=n-2", target: { kind: "note", id: "n-2" }, at: Date.now() - 8 * min, readAt: null },
  { id: "ntf-2", kind: "todo", title: "Tâche à faire aujourd’hui", body: "Corriger l'export CSV · Atlas", url: "/?view=todos&todo=t-1", target: { kind: "todo", id: "t-1" }, at: Date.now() - 2 * hour, readAt: null },
  { id: "ntf-3", kind: "reminder", title: "Idées en vrac", body: "Mes notes", url: "/?view=notes&note=n-3", target: { kind: "note", id: "n-3" }, at: Date.now() - 27 * hour, readAt: Date.now() - 20 * hour },
  // Agent news: a finished turn is a result; Nova's own entry is superseded by its live question below.
  { id: "ntf-4", kind: "agent", level: "info", group: "agent:s-atlas", title: "Orbit · Atlas", body: "Export CSV corrigé, 48 tests passent.", url: "/?session=s-atlas", target: { kind: "session", id: "s-atlas", state: "done" }, at: Date.now() - 30 * min, readAt: null },
  { id: "ntf-5", kind: "agent", level: "action", group: "agent:s-nova", title: "Nova", body: "Je déploie maintenant ?", url: "/?session=s-nova", target: { kind: "session", id: "s-nova", state: "done", ask: "question" }, at: Date.now() - 5 * min, readAt: null },
];
const inboxAgents = [
  { kind: "question", sessionId: "s-nova", name: "Nova", projectId: null, text: "Je déploie maintenant ?", at: new Date(Date.now() - 5 * min).toISOString() },
  { kind: "reply", sessionId: "s-atlas", name: "Atlas", projectId: null, text: "Export CSV corrigé.", at: new Date(Date.now() - 30 * min).toISOString() },
];
window.navigations = [];
window.addEventListener("noyau:native-navigation", (event) => { if (event.detail.session) window.navigations.push({ session: event.detail.session }); });
window.addEventListener("noyau:navigate-todo", (event) => window.navigations.push({ todo: event.detail.id }));
window.addEventListener("noyau:navigate-note", (event) => window.navigations.push({ note: event.detail.id }));
window.fireReminder = () => {
  feedItems = [{ id: `ntf-${feedItems.length + 10}`, kind: "reminder", title: "Plan de lancement Atlas", body: "Atlas", url: "/?view=notes&note=n-1", target: { kind: "note", id: "n-1" }, at: Date.now(), readAt: null }, ...feedItems];
  window.dispatchEvent(new Event("noyau:feed-refresh"));
};
const feedView = () => ({ items: feedItems, unread: feedItems.filter((item) => !item.readAt).length, total: feedItems.length });

// Fake import and OneNote: an Obsidian import creates « obsidian » notes, OneNote goes through the real states.
const oneNote = { configured: false, clientId: "", tenant: "common", connected: false, account: null, connectedAt: null, lastError: null, links: [], redirectUri: "https://noyau.exemple/api/oauth/onenote/callback" };
window.oneNote = oneNote;
async function noteSync(pathname, method, body, form) {
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (pathname === "/api/notes-sync/import") {
    const files = form.getAll("files").filter((file) => /\.md$/i.test(file.name));
    if (!files.length) throw fail(400, "Aucun fichier Markdown (.md) trouvé.");
    let created = 0;
    let unchanged = 0;
    for (const file of files) {
      const parts = file.name.includes("/") ? file.name.split("/").slice(1) : [file.name];
      const title = parts.at(-1).replace(/\.md$/i, "");
      if (notes.some((note) => note.title === title && note.origin)) { unchanged += 1; continue; }
      clock += min;
      notes = [{ ...base, id: `n-imp-${notes.length + 1}`, notebookId: form.get("notebookId"), title, body: (await file.text()).replace(/^---\n[\s\S]*?\n---\n/, ""), folder: parts.slice(0, -1).join("/"), tags: [], ownerId: ME, updatedBy: ME, createdAt: clock, updatedAt: clock, origin: form.get("format") }, ...notes];
      created += 1;
    }
    return { created, updated: 0, unchanged, conflicts: unchanged ? [{ title: "Journal", path: "Coffre/Journal.md" }] : [], errors: [], total: files.length };
  }
  if (pathname === "/api/notes-sync/onenote" && method === "GET") return oneNote;
  if (pathname === "/api/notes-sync/onenote/config") {
    if (!/^[0-9a-f-]{36}$/i.test(body.clientId)) throw fail(400, "Identifiant d'application (client) invalide : un GUID est attendu.");
    Object.assign(oneNote, { configured: true, clientId: body.clientId, tenant: body.tenant });
    return oneNote;
  }
  if (pathname === "/api/notes-sync/onenote/connect") { window.oneNoteConnect = true; Object.assign(oneNote, { connected: true, account: { name: "Alex", email: "alex@example.org" }, connectedAt: Date.now() - 2 * min }); return { url: "#connexion-microsoft" }; }
  if (pathname === "/api/notes-sync/onenote/notebooks") return { notebooks: [{ id: "on-nb", name: "Travail", sections: [{ id: "s-1", name: "Réunions" }, { id: "s-2", name: "Archives › 2025" }] }] };
  if (pathname === "/api/notes-sync/onenote/links" && method === "POST") {
    const link = { id: `on-${oneNote.links.length + 1}`, sectionId: body.sectionId, sectionName: body.sectionId === "s-1" ? "Réunions" : "2025", notebookName: "Travail", noyauNotebookId: body.notebookId, push: body.push, auto: true, lastSync: null, lastResult: null, lastError: null, pageCount: 0 };
    oneNote.links.push(link);
    return { link };
  }
  const linkMatch = /^\/api\/notes-sync\/onenote\/links\/([^/]+)(\/sync)?$/.exec(pathname);
  const link = linkMatch && oneNote.links.find((item) => item.id === linkMatch[1]);
  if (link && linkMatch[2]) {
    const fresh = !link.lastSync;
    Object.assign(link, { lastSync: Date.now(), pageCount: 3, lastResult: { created: fresh ? 3 : 0, updated: 0, pushed: 0, conflicts: fresh ? 0 : 1, errors: 0 } });
    if (fresh) for (const title of ["Point hebdo Orbit", "Rétro sprint 12", "Questions pour Sam"]) { clock += min; notes = [{ ...base, id: `n-on-${notes.length + 1}`, notebookId: link.noyauNotebookId, title, body: "Importée de OneNote.", ownerId: ME, updatedBy: ME, createdAt: clock, updatedAt: clock, origin: "onenote" }, ...notes]; }
    return fresh ? { created: 3, updated: 0, unchanged: 0, pushed: 0, conflicts: [], errors: [] } : { created: 0, updated: 0, unchanged: 2, pushed: 0, conflicts: [{ title: "Point hebdo Orbit" }], errors: [] };
  }
  if (link && method === "PATCH") { Object.assign(link, body); return oneNote; }
  if (link && method === "DELETE") { oneNote.links = oneNote.links.filter((item) => item !== link); return oneNote; }
  if (pathname === "/api/notes-sync/onenote" && method === "DELETE") { Object.assign(oneNote, { connected: false, account: null, links: [] }); return oneNote; }
  throw fail(400, "Route inconnue.");
}

async function api(url, options = {}) {
  const method = options.method || "GET";
  const form = options.body instanceof FormData ? options.body : null;
  const body = options.body && !form ? JSON.parse(options.body) : null;
  // A test can slow down a reply: window.apiDelay(url, method) returns a delay in ms.
  const delay = window.apiDelay?.(url, method);
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  window.apiCalls.push({ url, method, body: form ? { format: form.get("format"), notebookId: form.get("notebookId"), files: form.getAll("files").map((file) => file.name) } : body });
  const { pathname, searchParams: q } = new URL(url, location.origin);
  if (pathname.startsWith("/api/notes-sync")) return noteSync(pathname, method, body, form);
  if (pathname === "/api/profiles") return { profiles };
  if (pathname === "/api/todos") return { todos };
  if (pathname === "/api/inbox") return { items: inboxAgents };
  if (pathname === "/api/notifications/feed" && method === "GET") return feedView();
  if (pathname === "/api/notifications/feed/read") { feedItems = feedItems.map((item) => (!item.readAt && (!body.ids || body.ids.includes(item.id)) ? { ...item, readAt: Date.now() } : item)); return { unread: feedView().unread }; }
  if (pathname.startsWith("/api/notifications/feed") && method === "DELETE") { const id = pathname.split("/")[4]; feedItems = id ? feedItems.filter((item) => item.id !== id) : feedItems.filter((item) => !item.readAt); return { unread: feedView().unread }; }
  if (pathname === "/api/reminders" && method === "GET") return { reminders: reminders.filter((item) => (!q.get("kind") || item.target.kind === q.get("kind")) && (!q.get("id") || item.target.id === q.get("id"))).sort((a, b) => a.at - b.at) };
  if (pathname === "/api/reminders" && method === "POST") {
    const at = Date.parse(body.at);
    if (at < Date.now() - 60_000) throw fail(400, "Ce moment est déjà passé.");
    const target = notes.find((item) => item.id === body.target.id);
    const reminder = { id: `rem-${reminders.length + 2}`, target: body.target, title: "", label: target?.title || "", at, repeat: body.repeat };
    reminders = [...reminders, reminder];
    return { reminder };
  }
  if (pathname.startsWith("/api/reminders/") && method === "DELETE") { reminders = reminders.filter((item) => item.id !== pathname.split("/")[3]); return { removed: true }; }
  if (pathname === "/api/notes" && method === "GET") {
    const text = (q.get("q") || "").toLowerCase();
    const trash = q.get("trash") === "1";
    const visible = notes.filter((note) => Boolean(note.trashedAt) === trash);
    const list = visible.filter((note) => (!q.get("notebook") || note.notebookId === q.get("notebook")) && (!q.get("tag") || note.tags.includes(q.get("tag"))) && (!q.get("folder") || note.folder === q.get("folder") || note.folder.startsWith(`${q.get("folder")}/`)) && (q.get("pinned") !== "1" || note.pinnedBy.includes(ME)) && (!text || (`${note.title} ${note.body} ${note.tags.join(" ")}`.toLowerCase().includes(text) || pdfMatch(note, text))))
      .sort((a, b) => Number(b.pinnedBy.includes(ME)) - Number(a.pinnedBy.includes(ME)) || b.updatedAt - a.updatedAt);
    const tags = {};
    for (const note of notes.filter((item) => !item.trashedAt)) for (const tag of note.tags) tags[tag] = (tags[tag] || 0) + 1;
    const folders = [...new Set(notes.filter((note) => !note.trashedAt && note.folder).flatMap((note) => note.folder.split("/").map((_part, index, parts) => parts.slice(0, index + 1).join("/"))))].sort();
    return { profileId: ME, notes: list.map((note) => ({ ...summary(note), ...pdfMatch(note, text) })), total: list.length, tags: Object.entries(tags).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count), folders, trashCount: notes.filter((note) => note.trashedAt).length,
      notebooks: notebooks.map((notebook) => ({ ...notebook, access: level(notebook), count: notes.filter((note) => !note.trashedAt && note.notebookId === notebook.id).length })) };
  }
  if (pathname === "/api/notes/notebooks" && method === "POST") {
    const notebook = body.projectId ? { id: `nb-${body.projectId}`, name: projects.find((p) => p.id === body.projectId).name, color: "violet", ownerId: ME, projectId: body.projectId, sharing: { mode: "private", users: [] } } : { id: `nb-${notebooks.length + 1}`, name: body.name, color: "amber", ownerId: ME, projectId: null, sharing: { mode: "private", users: [] } };
    notebooks = [...notebooks, notebook];
    return { notebook: { ...notebook, access: "owner", count: 0 } };
  }
  const notebookMatch = /^\/api\/notes\/notebooks\/([^/]+)$/.exec(pathname);
  if (notebookMatch && method === "PATCH") { notebooks = notebooks.map((nb) => (nb.id === notebookMatch[1] ? { ...nb, ...body } : nb)); return { notebook: notebooks.find((nb) => nb.id === notebookMatch[1]) }; }
  if (pathname === "/api/notes" && method === "POST") {
    clock += min;
    const notebookId = body.notebookId || "nb-me";
    const note = { ...base, id: `n-new-${notes.length + 1}`, notebookId, projectId: notebooks.find((nb) => nb.id === notebookId).projectId, title: body.title || "", body: body.body || "", tags: body.tags || [], folder: body.folder || "", pinnedBy: body.pinned ? [ME] : [], ownerId: ME, updatedBy: ME, createdAt: clock, updatedAt: clock };
    notes = [note, ...notes];
    return { note: view(note) };
  }
  // Fake AI rewrite: "checklist" turns every line into a checkbox, "fail" simulates a down model.
  const ai = /^\/api\/notes\/([^/]+)\/ai$/.exec(pathname);
  if (ai && method === "POST") {
    if (/fail/i.test(body.prompt)) throw new Error("L'IA ne répond pas. Réessayez dans un instant.");
    return { body: String(body.body).split("\n").filter((line) => line.trim()).map((line) => `- [ ] ${line.replace(/^[-*]\s+(\[[ xX]\]\s+)?/, "")}`).join("\n") };
  }
  const match = /^\/api\/notes\/([^/]+)(\/restore)?$/.exec(pathname);
  const note = match && notes.find((item) => item.id === match[1]);
  if (!note) throw fail(404, "Note introuvable.");
  if (method === "GET") return { note: view(note) };
  if (method === "PATCH") {
    if (window.conflictOnce && body.body !== undefined) {
      window.conflictOnce = false;
      note.body = "Version de Léa : la bêta est repoussée à mardi.";
      note.updatedBy = "p-lea";
      note.updatedAt = clock += min;
      throw fail(409, "La note a changé entre-temps.", { current: view(note) });
    }
    if (body.baseUpdatedAt && body.baseUpdatedAt !== note.updatedAt) throw fail(409, "La note a changé entre-temps.", { current: view(note) });
    if (body.pinned !== undefined) note.pinnedBy = body.pinned ? [ME] : [];
    for (const key of ["title", "body", "folder", "notebookId", "sharing"]) if (body[key] !== undefined) note[key] = body[key];
    if (body.tags !== undefined) note.tags = String(body.tags).split(",").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean);
    note.updatedAt = clock += min;
    note.updatedBy = ME;
    return { note: view(note) };
  }
  if (method === "DELETE") {
    if (q.get("purge") === "1") { notes = notes.filter((item) => item !== note); return { removed: true }; }
    note.trashedAt = clock;
    return { note: view(note) };
  }
  if (match[2]) { note.trashedAt = null; return { note: view(note) }; }
  throw fail(400, "Route inconnue.");
}

setPushState({ permission: params.get("push") || "default", enable: async () => { window.pushEnabled = true; setPushState({ permission: "active" }); } });
const bar = <header className="topbar ny-topbar"><div className="ny-topbar-title"><h2>Notes</h2></div><div className="top-actions ny-topbar-actions"><NotificationBell api={api}/></div></header>;
createRoot(document.getElementById("root")).render(<div style={{ height: "100dvh", display: "flex", flexDirection: "column" }}>{bar}<NotificationToasts api={api}/><NotesView api={api} sessions={sessions} projects={projects} profileId={ME} onOpenSession={(id) => window.openedSessions.push(id)}/></div>);
