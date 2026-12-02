// SPDX-License-Identifier: AGPL-3.0-only
// Notes fictives du mode démo : mêmes réponses que /api/notes, en mémoire.
import { localized } from "./demo-english.js";

const fold = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const plain = (body) => String(body || "").replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "").replace(/[*_`~|]+/g, "").replace(/\s+/g, " ").trim();

export function createNotesDemo({ me = "demo", now = Date.now() } = {}) {
  const min = 60_000;
  const day = 86_400_000;
  const notebooks = localized([
    { id: "demo-nb-me", name: "Mes notes", personal: true, color: "slate", ownerId: me, projectId: null, sharing: { mode: "private", users: [] } },
    { id: "demo-nb-team", name: "Équipe", color: "blue", ownerId: me, projectId: null, sharing: { mode: "everyone", access: "write", users: [] } },
    { id: "demo-nb-atlas", name: "Atlas", color: "violet", ownerId: me, projectId: "atlas", sharing: { mode: "private", users: [] } },
  ]);
  const base = { folder: "", tags: [], pinnedBy: [], sharing: { mode: "private", users: [] }, trashedAt: null, via: null, ownerId: me, updatedBy: me, links: {} };
  const notes = localized([
    { ...base, id: "demo-note-1", notebookId: "demo-nb-atlas", title: "Plan de lancement Atlas", tags: ["lancement", "roadmap"], pinnedBy: [me], folder: "Produit", createdAt: now - 3 * day, updatedAt: now - 12 * min,
      body: "## Objectifs\n\n- [x] Figer le périmètre de la v1\n- [ ] Relire la page tarifs\n- [ ] Préparer l'annonce\n\n> Lancement visé : semaine 49.\n\n| Étape | Responsable |\n| --- | --- |\n| Bêta | Alex |\n| Annonce | Léa |" },
    { ...base, id: "demo-note-2", notebookId: "demo-nb-team", title: "Compte rendu du 24", tags: ["réunion"], folder: "Réunions/2026", createdAt: now - 2 * day, updatedAt: now - 2 * 60 * min,
      body: "Présents : Alex, Léa, Sam.\n\n1. Bêta ouverte lundi.\n2. Retours clients regroupés dans le plan de lancement.\n\nProchaine réunion jeudi." },
    { ...base, id: "demo-note-3", notebookId: "demo-nb-me", title: "Idées en vrac", tags: ["idées"], createdAt: now - 6 * day, updatedAt: now - 3 * day,
      body: "- Mode hors ligne pour la liste de courses\n- Raccourci pour dupliquer une tâche\n- Thème sépia ?" },
    { ...base, id: "demo-note-4", notebookId: "demo-nb-atlas", title: "Notes de l'agent", tags: ["api"], folder: "Produit/API", via: "Agent · Atlas", createdAt: now - 40 * min, updatedAt: now - 40 * min,
      body: "Les routes `/v2/export` renvoient maintenant du CSV en flux." },
  ]);
  const projectOf = (note) => notebooks.find((notebook) => notebook.id === note.notebookId)?.projectId || null;
  const summary = (note) => ({ ...note, body: undefined, projectId: projectOf(note), snippet: plain(note.body).slice(0, 180), pinned: note.pinnedBy.includes(me), shared: note.sharing.mode !== "private", access: "owner", remindAt: null, origin: null, matchFile: null });
  const view = (note) => ({ ...summary(note), body: note.body, snippet: undefined, backlinks: [] });

  return function route(method, url, body = {}) {
    const { pathname, searchParams: q } = new URL(url, "http://demo.local");
    if (!pathname.startsWith("/api/notes")) return undefined;
    const one = /^\/api\/notes\/(demo-note-[\w-]+)$/.exec(pathname)?.[1];
    if (method === "GET" && pathname === "/api/notes") {
      const text = fold(q.get("q") || "");
      const trash = q.get("trash") === "1";
      const list = notes.filter((note) => Boolean(note.trashedAt) === trash
        && (!q.get("notebook") || note.notebookId === q.get("notebook"))
        && (!q.get("tag") || note.tags.includes(q.get("tag")))
        && (!q.get("folder") || note.folder === q.get("folder") || note.folder.startsWith(`${q.get("folder")}/`))
        && (q.get("pinned") !== "1" || note.pinnedBy.includes(me))
        && (!text || text.split(/\s+/).every((term) => fold(`${note.title} ${note.body} ${note.tags.join(" ")}`).includes(term))))
        .sort((a, b) => Number(b.pinnedBy.includes(me)) - Number(a.pinnedBy.includes(me)) || b.updatedAt - a.updatedAt);
      const tags = {};
      for (const note of notes.filter((item) => !item.trashedAt)) for (const tag of note.tags) tags[tag] = (tags[tag] || 0) + 1;
      const folders = [...new Set(notes.filter((note) => !note.trashedAt && note.folder).flatMap((note) => note.folder.split("/").map((_part, index, parts) => parts.slice(0, index + 1).join("/"))))].sort();
      return {
        profileId: me, notes: list.map(summary), total: list.length, folders, trashCount: notes.filter((note) => note.trashedAt).length,
        tags: Object.entries(tags).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
        notebooks: notebooks.map((notebook) => ({ ...notebook, access: "owner", count: notes.filter((note) => !note.trashedAt && note.notebookId === notebook.id).length })),
      };
    }
    if (method === "GET" && pathname === "/api/notes/notebooks") return { notebooks: notebooks.map((notebook) => ({ ...notebook, access: "owner" })) };
    const note = one && notes.find((item) => item.id === one);
    if (method === "GET" && note) return { note: view(note) };
    if (method === "PATCH" && note) {
      for (const key of ["title", "body", "folder"]) if (typeof body[key] === "string") note[key] = body[key];
      if (typeof body.pinned === "boolean") note.pinnedBy = body.pinned ? [...new Set([...note.pinnedBy, me])] : note.pinnedBy.filter((id) => id !== me);
      if (body.tags !== undefined) note.tags = String(body.tags).split(",").map((tag) => tag.trim()).filter(Boolean);
      note.updatedAt = Date.now();
      return { note: view(note) };
    }
    if (method === "POST" && pathname === "/api/notes") {
      const created = { ...base, id: `demo-note-${notes.length + 1}-${Date.now().toString(36)}`, notebookId: body.notebookId || "demo-nb-me", title: String(body.title || ""), body: String(body.body || ""), tags: body.tags || [], folder: body.folder || "", createdAt: Date.now(), updatedAt: Date.now() };
      notes.unshift(created);
      return { note: view(created) };
    }
    if (method === "DELETE" && note) { note.trashedAt = Date.now(); return { note: view(note) }; }
    if (method === "POST" && one === undefined && /\/restore$/.test(pathname)) {
      const target = notes.find((item) => pathname.includes(`/${item.id}/`));
      if (target) target.trashedAt = null;
      return target ? { note: view(target) } : { ok: true };
    }
    return { ok: true };
  };
}
