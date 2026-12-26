// SPDX-License-Identifier: AGPL-3.0-only
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { NoyauLoading } from "./noyau-loader.jsx";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppIcon } from "./app-icon.jsx";
import { tr, trPlural } from "./i18n.js";
import { relativeDate, upcomingDate } from "./relative-date.js";
import { ReminderButton } from "./notification-center.jsx";
import ShareDialog from "./share-dialog.jsx";
import { NotesSyncDialog } from "./notes-import.jsx";
import { autoSyncLocalVaults } from "./obsidian-local.js";
import { NOTE_FILE_MAX_BYTES, NoteAttachment, NoteImage, isNoteFile, uploadName, uploadNoteFile } from "./note-file.jsx";
import { KIND_ICON, internalHref, internalTarget, linkLabel } from "./note-links.js";
import { SwipeRow } from "./mobile/swipe-row.jsx";
import { NoteAi } from "./note-ai.jsx";
import { Skeleton, SkeletonBar } from "./ui/skeleton.jsx";
import "./notes.css";
import { noyauConfirm } from "./dialog-host.jsx";

export { relativeDate, internalTarget };

// Visual editor loaded separately: tiptap only weighs on the Notes view.
const loadRichEditor = () => import("./note-rich-editor.jsx");
const RichEditor = lazy(loadRichEditor);

const SAVE_DELAY = 700;
const PHONE = "(max-width: 759px)";
const MODE_KEY = "noyau:notes-mode";
const FORMAT_KEY = "noyau:notes-format";
const ORIGINS = { markdown: "Markdown", obsidian: "Obsidian", notion: "Notion", enex: "Evernote", onenote: "OneNote" };

// Editor "•••" menu on phone: reminder, share and trash, so the bar fits in 375 px.
function MoreMenu({ items }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const button = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const entries = () => [...(anchor.current?.querySelectorAll('[role="menuitem"]') || [])];
    entries()[0]?.focus();
    const key = (event) => {
      if (event.key === "Escape") { event.stopPropagation(); setOpen(false); button.current?.focus(); return; }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const list = entries();
      const index = list.indexOf(document.activeElement);
      list[(index + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    };
    const away = (event) => { if (!anchor.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", away, true); };
  }, [open]);
  if (!items.length) return null;
  return <div className="nyn-more" ref={anchor}>
    <button ref={button} type="button" className="nyn-icon" aria-label={tr("common.moreActions")} title={tr("common.moreActions")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}><AppIcon name="more" size={16}/></button>
    {open && <div className="nyn-more-menu" role="menu" aria-label={tr("notes.noteActions")}>
      {items.map((item) => <button type="button" role="menuitem" key={item.label} className={item.danger ? "nyn-danger" : undefined} onClick={() => { setOpen(false); item.run(); }}>
        <AppIcon name={item.icon} size={15}/><span>{item.label}{item.hint && <small>{item.hint}</small>}</span>
      </button>)}
    </div>}
  </div>;
}

// Three columns (200 + 240 px + editor) need room: Notes narrower than this (an iPad in portrait beside the sidebar) shows the list, then the note, like a phone.
const NARROW_NOTES_PX = 720;
function useNarrow(root) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || typeof ResizeObserver !== "function") return undefined;
    const update = () => setNarrow(node.getBoundingClientRect().width < NARROW_NOTES_PX);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [root]);
  return narrow;
}

function usePhone() {
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(PHONE).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined;
    const query = matchMedia(PHONE);
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));


// Same cleanup as server-side plainText, for the excerpt updated locally after a save.
export const plainSnippet = (body) => String(body || "").replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "").replace(/[*_`~|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 180);

function scopeTitle(scope, notebooks) {
  if (scope.kind === "pinned") return tr("notes.pinnedFemininePlural");
  if (scope.kind === "trash") return tr("common.trash");
  if (scope.kind === "tag") return `#${scope.id}`;
  if (scope.kind === "folder") return scope.id.split("/").at(-1);
  if (scope.kind === "notebook") return notebookName(notebooks.find((notebook) => notebook.id === scope.id));
  return tr("notes.allNotes");
}

const notebookName = (notebook) => (!notebook ? tr("common.notebook") : notebook.personal ? tr("notes.myNotes") : notebook.name);
const sharingLabel = (sharing) => (sharing?.mode === "everyone" ? tr("notes.visibleEveryone") : sharing?.mode === "users" ? tr("common.sharedFeminine") : tr("notes.private"));

function LinkPicker({ loadTodos, sessions, notes, onPick, onClose }) {
  const [kind, setKind] = useState("session");
  const [query, setQuery] = useState("");
  const [todos, setTodos] = useState(null);
  const input = useRef(null);
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, [kind]);
  useEffect(() => { if (kind === "todo" && !todos) loadTodos().then(setTodos); }, [kind, todos, loadTodos]);
  const needle = query.trim().toLowerCase();
  const items = (kind === "session" ? sessions.map((session) => ({ id: session.id, label: session.name, detail: session.project?.name || "" }))
    : kind === "todo" ? (todos || []).filter((todo) => todo.status !== "done").map((todo) => ({ id: todo.id, label: todo.text, detail: todo.ref || "" }))
      : notes.map((note) => ({ id: note.id, label: note.title || tr("common.untitled"), detail: "" })))
    .filter((item) => !needle || `${item.label} ${item.detail}`.toLowerCase().includes(needle)).slice(0, 30);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [kind, needle]);
  const pick = (item) => item && onPick(linkLabel(item.label) || tr("common.untitled"), internalHref(kind, item.id));
  return <div className="nyn-picker" role="dialog" aria-label={tr("notes.insertLink")} onMouseDown={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }} onKeyDown={(event) => {
    if (event.key === "Escape") { event.stopPropagation(); onClose(); }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, items.length - 1)); }
    if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    if (event.key === "Enter") { event.preventDefault(); pick(items[active]); }
  }}>
    <div className="nyn-picker-head">
      <div className="nyn-seg" role="tablist">
        {[["session", tr("notes.agentsThreads")], ["todo", tr("common.tasks")], ["note", tr("common.notes")]].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={kind === id} onClick={() => setKind(id)}>{label}</button>)}
      </div>
      <button type="button" className="nyn-icon" aria-label={tr("common.close")} onClick={onClose}><AppIcon name="close" size={14}/></button>
    </div>
    <input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("notes.search")} aria-label={tr("common.search")}/>
    <ul role="listbox">
      {kind === "todo" && !todos && <li className="nyn-muted">{tr("common.loading")}</li>}
      {items.map((item, index) => <li key={item.id} role="option" aria-selected={index === active}><button type="button" onMouseEnter={() => setActive(index)} onClick={() => pick(item)}><AppIcon name={KIND_ICON[kind]} size={14}/><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}</button></li>)}
      {(kind !== "todo" || todos) && !items.length && <li className="nyn-muted">{tr("notes.nothingLink")}</li>}
    </ul>
  </div>;
}

function Preview({ body, onLink, labels }) {
  const components = useMemo(() => ({
    img({ src, alt }) {
      if (!src) return <span className="nyn-upload-pending"><AppIcon name="image" size={13}/>{alt}</span>;
      if (isNoteFile(src)) return <NoteImage src={src} alt={alt}/>;
      return <img src={src} alt={alt || ""} loading="lazy"/>;
    },
    a({ href, children }) {
      if (!href) return <span className="nyn-upload-pending"><AppIcon name="paperclip" size={13}/>{children}</span>;
      if (isNoteFile(href)) return <NoteAttachment href={href}>{children}</NoteAttachment>;
      const target = internalTarget(href);
      if (!target) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
      return <button type="button" className={`nyn-chip nyn-chip-${target.kind}`} onClick={() => onLink(target)} title={labels[target.kind]}><AppIcon name={KIND_ICON[target.kind]} size={12}/>{children}</button>;
    },
  }), [onLink, labels]);
  const root = useRef(null);
  // Edge fade on a scrolling table or code block, to show there are more columns to see.
  useEffect(() => {
    const node = root.current;
    if (!node) return undefined;
    const mark = (element) => {
      const max = element.scrollWidth - element.clientWidth;
      element.classList.toggle("nyn-more-right", max > 1 && element.scrollLeft < max - 1);
      element.classList.toggle("nyn-more-left", max > 1 && element.scrollLeft > 1);
    };
    const all = () => node.querySelectorAll("table, pre").forEach(mark);
    const scroll = (event) => { if (event.target instanceof Element && event.target.matches("table, pre")) mark(event.target); };
    all();
    node.addEventListener("scroll", scroll, true);
    const observer = new ResizeObserver(all);
    observer.observe(node);
    return () => { node.removeEventListener("scroll", scroll, true); observer.disconnect(); };
  }, [body]);
  if (!body.trim()) return <p className="nyn-muted">{tr("notes.nothingShowYet")}</p>;
  return <div className="nyn-markdown" ref={root}><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>{body}</ReactMarkdown></div>;
}

// embedded: inside a Multichat slot, the list then the note (like the phone), sized by the slot; the opened note is reported to onSelectNote.
export function NotesView({ api, cache = null, sessions = [], projects = [], onOpenSession, profileId: activeProfile, embedded = false, initialNoteId = null, onSelectNote }) {
  const root = useRef(null);
  const phoneScreen = usePhone();
  const narrow = useNarrow(root);
  const phone = phoneScreen || narrow;
  const single = phone || embedded;
  const search = useRef(null);
  const editor = useRef(null);
  const titleInput = useRef(null);
  const [data, setData] = useState(() => cache?.get() || { notes: [], notebooks: [], tags: [], folders: [], total: 0, trashCount: 0 });
  const [loaded, setLoaded] = useState(() => Boolean(cache?.get()));
  const [error, setError] = useState("");
  const [scope, setScope] = useState({ kind: "all" });
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(() => (embedded ? initialNoteId : new URLSearchParams(location.search).get("note")));
  const [note, setNote] = useState(null);
  const reportNote = useRef(onSelectNote);
  reportNote.current = onSelectNote;
  useEffect(() => { if (embedded) reportNote.current?.(selectedId || null); }, [embedded, selectedId]);
  useEffect(() => {
    if (embedded) return undefined;
    const open = (event) => { if (event.detail?.id) setSelectedId(event.detail.id); };
    window.addEventListener("noyau:navigate-note", open);
    return () => window.removeEventListener("noyau:navigate-note", open);
  }, []);
  const [draft, setDraft] = useState(null);
  const [save, setSave] = useState("saved");
  const [conflict, setConflict] = useState(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [mode, setMode] = useState(() => { try { return localStorage.getItem(MODE_KEY) || "edit"; } catch { return "edit"; } });
  // Visual editor by default; "markdown" keeps raw input for those who prefer it.
  const [format, setFormat] = useState(() => { try { return localStorage.getItem(FORMAT_KEY) === "markdown" ? "markdown" : "rich"; } catch { return "rich"; } });
  const [details, setDetails] = useState(false);
  const [toast, setToast] = useState(null);
  const rich = useRef(null);
  const focusProxy = useRef(null);
  const todosCache = useRef(null);
  const [profiles, setProfiles] = useState([]);
  const [sharing, setSharing] = useState(null);
  // Back from Microsoft sign-in: ?onenote=connected|error opens the OneNote tab directly.
  const [syncing, setSyncing] = useState(() => {
    const value = new URLSearchParams(location.search);
    const state = value.get("onenote");
    if (!state) return null;
    const message = value.get("message");
    value.delete("onenote"); value.delete("message");
    history.replaceState(history.state, "", `${location.pathname}${value.toString() ? `?${value}` : ""}${location.hash}`);
    return { tab: "onenote", flash: state === "error" ? { error: message || tr("notes.couldNotSignMicrosoft") } : null };
  });
  const [picker, setPicker] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const imageInput = useRef(null);
  const [newNotebook, setNewNotebook] = useState(null);
  const [height, setHeight] = useState(null);
  const latest = useRef({ note: null, draft: null });
  const focusAfterOpen = useRef(null);
  // Enter in the title before the editor finishes loading: the cursor waits for it.
  const pendingRichFocus = useRef(null);
  useEffect(() => { loadRichEditor(); }, []);
  const timer = useRef(null);

  // Height: the view fills the screen under the header, each column scrolls on its own.
  useLayoutEffect(() => {
    if (single) { setHeight(null); return undefined; }
    const measure = () => { const top = root.current?.getBoundingClientRect().top ?? 0; setHeight(`calc(100dvh / var(--ny-zoom, 1) - ${Math.max(0, Math.round(top + window.scrollY))}px)`); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [single]);

  useEffect(() => { try { localStorage.setItem(MODE_KEY, mode); } catch {} }, [mode]);
  useEffect(() => { try { localStorage.setItem(FORMAT_KEY, format); } catch {} }, [format]);
  useEffect(() => { if (!toast) return undefined; const wait = setTimeout(() => setToast(null), 6000); return () => clearTimeout(wait); }, [toast]);
  const loadTodos = useCallback(() => {
    if (!todosCache.current) todosCache.current = api("/api/todos").then((value) => value.todos || []).catch(() => { todosCache.current = null; return []; });
    return todosCache.current;
  }, [api]);
  useEffect(() => { api("/api/profiles").then((value) => setProfiles(value.profiles || [])).catch(() => {}); }, [api]);

  const params = useMemo(() => {
    const value = new URLSearchParams();
    if (query.trim()) value.set("q", query.trim());
    if (scope.kind === "notebook") value.set("notebook", scope.id);
    if (scope.kind === "tag") value.set("tag", scope.id);
    if (scope.kind === "folder") { value.set("folder", scope.id); if (scope.notebook) value.set("notebook", scope.notebook); }
    if (scope.kind === "pinned") value.set("pinned", "1");
    if (scope.kind === "trash") value.set("trash", "1");
    return value.toString();
  }, [query, scope]);

  const refresh = useCallback(async () => {
    try {
      const value = await api(`/api/notes${params ? `?${params}` : ""}`);
      setData(value);
      if (!params) cache?.set(value);
      setError("");
    } catch (failure) { setError(failure.message); } finally { setLoaded(true); }
  }, [api, params, cache]);
  useEffect(() => { const wait = setTimeout(refresh, query ? 160 : 0); return () => clearTimeout(wait); }, [refresh, query]);
  // Obsidian vaults on this computer run automatically: one pass when Notes opens, without a permission prompt.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") return undefined;
    let alive = true;
    autoSyncLocalVaults(api).then((count) => { if (alive && count) refreshRef.current(); }).catch(() => {});
    return () => { alive = false; };
  }, [api]);

  // Opening a note: keep the URL current so a ?note= link reopens it.
  useEffect(() => {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set("note", selectedId); else url.searchParams.delete("note");
    history.replaceState(history.state, "", `${url.pathname}${url.search}`);
    setReminderOpen(false);
    setPicker(false);
    setAiOpen(false);
    if (!selectedId) { setNote(null); setDraft(null); return undefined; }
    let alive = true;
    api(`/api/notes/${encodeURIComponent(selectedId)}`).then(({ note: value }) => {
      if (!alive) return;
      setNote(value);
      // What was typed during creation (in the relay field) becomes the start of the title.
      const typed = focusAfterOpen.current && focusProxy.current ? focusProxy.current.value : "";
      if (typed) focusProxy.current.value = "";
      setDraft({ title: value.title || typed, body: value.body, tags: value.tags.join(", "), folder: value.folder });
      setSave(typed && !value.title ? "dirty" : "saved");
      if (typed && !value.title) { clearTimeout(timer.current); timer.current = setTimeout(() => flush(), SAVE_DELAY); }
      setConflict(null);
      if (focusAfterOpen.current) focusAfterOpen.current = "ready";
    }).catch((failure) => { if (alive) { setError(failure.message); setSelectedId(null); } });
    return () => { alive = false; };
  }, [selectedId, api]);

  // Offline changes sent: the list and the open note take the server version, without losing the current input.
  useEffect(() => {
    const synced = (event) => {
      if (!(event.detail?.collections || []).includes("notes")) return;
      refreshRef.current();
      const { note: open, draft: typing } = latest.current;
      if (!open) return;
      const realId = event.detail?.ids?.[open.id] || open.id;
      if (realId !== open.id) setSelectedId(realId);
      api(`/api/notes/${encodeURIComponent(realId)}`).then(({ note: fresh }) => {
        const unsaved = typing && (typing.title !== open.title || typing.body !== open.body || typing.tags !== open.tags.join(", ") || typing.folder !== open.folder);
        setNote(fresh);
        if (!unsaved) { setDraft({ title: fresh.title, body: fresh.body, tags: fresh.tags.join(", "), folder: fresh.folder }); setSave("saved"); }
      }).catch(() => {});
    };
    window.addEventListener("noyau:offline-synced", synced);
    return () => window.removeEventListener("noyau:offline-synced", synced);
  }, [api]);

  latest.current = { note, draft };
  // Focus as soon as the Title field exists: a requestAnimationFrame sometimes ran before it mounted.
  useLayoutEffect(() => {
    if (focusAfterOpen.current !== "ready" || !titleInput.current) return;
    focusAfterOpen.current = null;
    const input = titleInput.current;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  });

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const { note: current, draft: pending } = latest.current;
    if (!current || !pending || current.access === "read" || current.trashedAt) return;
    const changes = {};
    if (pending.title !== current.title) changes.title = pending.title;
    if (pending.body !== current.body) changes.body = pending.body;
    if (pending.tags !== current.tags.join(", ")) changes.tags = pending.tags;
    if (pending.folder !== current.folder) changes.folder = pending.folder;
    if (!Object.keys(changes).length) { setSave("saved"); return; }
    setSave("saving");
    try {
      const { note: saved } = await api(`/api/notes/${encodeURIComponent(current.id)}`, { method: "PATCH", body: JSON.stringify({ ...changes, baseUpdatedAt: current.updatedAt }) });
      setNote(saved);
      if (latest.current.draft === pending) setSave("saved"); else timer.current = setTimeout(() => flush(), SAVE_DELAY);
      setData((value) => ({ ...value, notes: value.notes.map((item) => (item.id === saved.id ? { ...item, title: saved.title, tags: saved.tags, folder: saved.folder, updatedAt: saved.updatedAt, snippet: plainSnippet(saved.body) } : item)) }));
    } catch (failure) {
      if (failure.status === 409 && failure.body?.current) { setConflict(failure.body.current); setSave("conflict"); return; }
      setSave("error");
      setError(failure.message);
    }
  }, [api]);

  function edit(changes) {
    setDraft((value) => ({ ...value, ...changes }));
    setSave("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(), SAVE_DELAY);
  }
  useEffect(() => () => { flush(); }, [selectedId, flush]);
  useEffect(() => {
    const leave = () => { flush(); };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [flush]);

  const notebooks = data.notebooks;
  const profileId = data.profileId || activeProfile;
  const currentNotebook = scope.kind === "notebook" ? notebooks.find((notebook) => notebook.id === scope.id) : scope.kind === "folder" && scope.notebook ? notebooks.find((notebook) => notebook.id === scope.notebook) : null;
  const canCreate = scope.kind !== "trash" && (!currentNotebook || currentNotebook.access !== "read");

  async function create() {
    if (!canCreate) return;
    // iOS only opens the keyboard during the gesture: a relay field keeps it open until the title.
    if (focusProxy.current) { focusProxy.current.value = ""; focusProxy.current.focus({ preventScroll: true }); }
    setDetails(false);
    await flush();
    try {
      const body = { title: "", body: "" };
      if (currentNotebook) body.notebookId = currentNotebook.id;
      if (scope.kind === "tag") body.tags = [scope.id];
      if (scope.kind === "folder") body.folder = scope.id;
      if (scope.kind === "pinned") body.pinned = true;
      const { note: created } = await api("/api/notes", { method: "POST", body: JSON.stringify(body) });
      setQuery("");
      setData((value) => ({ ...value, notes: [{ ...created, snippet: "" }, ...value.notes], total: value.total + 1 }));
      setSelectedId(created.id);
      setMode((value) => (value === "preview" ? "edit" : value));
      focusAfterOpen.current = "title";
      refresh();
    } catch (failure) { setError(failure.message); }
  }

  async function patch(changes) {
    if (!note) return;
    await flush();
    try {
      const { note: saved } = await api(`/api/notes/${encodeURIComponent(note.id)}`, { method: "PATCH", body: JSON.stringify(changes) });
      setNote(saved);
      refresh();
      return saved;
    } catch (failure) { setError(failure.message); throw failure; }
  }

  async function remove(target = note) {
    if (!target) return;
    clearTimeout(timer.current);
    try {
      if (target.trashedAt) await api(`/api/notes/${encodeURIComponent(target.id)}?purge=1`, { method: "DELETE" });
      else {
        await flush();
        setData((value) => ({ ...value, notes: value.notes.filter((item) => item.id !== target.id), total: Math.max(0, value.total - 1) }));
        await api(`/api/notes/${encodeURIComponent(target.id)}`, { method: "DELETE" });
        setToast({ text: tr("notes.movedTrash2", target.title || tr("common.untitled")), undo: target.id });
      }
      setSelectedId((current) => (current === target.id ? null : current));
      refresh();
    } catch (failure) { setError(failure.message); }
  }

  async function undoTrash(id) {
    setToast(null);
    try { await api(`/api/notes/${encodeURIComponent(id)}/restore`, { method: "POST" }); refresh(); } catch (failure) { setError(failure.message); }
  }

  async function togglePin(item) {
    setData((value) => ({ ...value, notes: value.notes.map((entry) => (entry.id === item.id ? { ...entry, pinned: !item.pinned } : entry)) }));
    try {
      const { note: saved } = await api(`/api/notes/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ pinned: !item.pinned }) });
      if (latest.current.note?.id === saved.id) setNote(saved);
      setToast({ text: saved.pinned ? tr("notes.notePinned") : tr("notes.noteUnpinned") });
      refresh();
    } catch (failure) { setError(failure.message); refresh(); }
  }

  async function restore() {
    try {
      const { note: value } = await api(`/api/notes/${encodeURIComponent(note.id)}/restore`, { method: "POST" });
      setNote(value);
      refresh();
    } catch (failure) { setError(failure.message); }
  }

  async function createNotebook(name) {
    try {
      const { notebook } = await api("/api/notes/notebooks", { method: "POST", body: JSON.stringify({ name }) });
      setNewNotebook(null);
      setScope({ kind: "notebook", id: notebook.id });
    } catch (failure) { setError(failure.message); }
  }

  async function shareNotebook(notebook, value) {
    await api(`/api/notes/notebooks/${encodeURIComponent(notebook.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: value }) });
    refresh();
  }

  async function removeNotebook(notebook) {
    if (!await noyauConfirm(tr("notes.deleteNotebookNotesGoTrash", notebook.name), { tone: "danger", confirmLabel: tr("common.delete") })) return;
    try {
      await api(`/api/notes/notebooks/${encodeURIComponent(notebook.id)}`, { method: "DELETE" });
      setScope({ kind: "all" });
    } catch (failure) { setError(failure.message); }
  }

  const insert = useCallback((text) => {
    const area = editor.current;
    const body = latest.current.draft?.body || "";
    const start = area ? area.selectionStart : body.length;
    const end = area ? area.selectionEnd : body.length;
    edit({ body: body.slice(0, start) + text + body.slice(end) });
    requestAnimationFrame(() => { if (area) { area.focus(); area.setSelectionRange(start + text.length, start + text.length); } });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const insertLink = (label, href) => {
    setPicker(false);
    if (format === "rich" && rich.current) rich.current.insertLink(label, href);
    else insert(`[${label}](${href})`);
  };

  // Pasted, dropped or picked files: an "Uploading ..." marker at the cursor, replaced by the link once uploaded.
  async function replaceInNote(noteId, from, to) {
    if (latest.current.note?.id === noteId) {
      setDraft((value) => (value ? { ...value, body: value.body.replace(from, to) } : value));
      setSave("dirty");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => flush(), SAVE_DELAY);
      return;
    }
    try {
      const { note: other } = await api(`/api/notes/${encodeURIComponent(noteId)}`);
      if (other.body.includes(from)) await api(`/api/notes/${encodeURIComponent(noteId)}`, { method: "PATCH", body: JSON.stringify({ body: other.body.replace(from, to), baseUpdatedAt: other.updatedAt }) });
    } catch {}
  }

  function attach(list) {
    const current = latest.current.note;
    if (!current || current.trashedAt || current.access === "read") return;
    const picked = [...(list || [])].filter((file) => file && file.size >= 0);
    if (!picked.length) return;
    const tooBig = picked.filter((file) => file.size > NOTE_FILE_MAX_BYTES);
    if (tooBig.length) setError(tr("notes.over20MbWasNot", tooBig.map((file) => file.name).join(", ")));
    const jobs = picked.filter((file) => file.size <= NOTE_FILE_MAX_BYTES).map((file) => {
      const name = uploadName(file);
      const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const label = linkLabel(tr("notes.uploading2", name));
      return { file, name, key, marker: /^image\//.test(file.type) ? `![${label}]()` : `[${label}]()` };
    });
    if (!jobs.length) return;
    if (format === "rich" && rich.current) rich.current.insertMarkdown(jobs.map((job) => job.marker).join("\n\n"));
    else {
      const area = editor.current;
      const body = latest.current.draft?.body || "";
      const start = area ? area.selectionStart : body.length;
      const before = start > 0 && body[start - 1] !== "\n" ? "\n" : "";
      insert(`${before}${jobs.map((job) => job.marker).join("\n")}\n`);
    }
    setUploads((value) => [...value, ...jobs.map(({ key, name }) => ({ key, name, progress: 0 }))]);
    for (const job of jobs) {
      uploadNoteFile(job.file, current.id, { name: job.name, onProgress: (progress) => setUploads((value) => value.map((item) => (item.key === job.key ? { ...item, progress } : item))) })
        .then((sent) => replaceInNote(current.id, job.marker, sent.markdown))
        .catch((failure) => { replaceInNote(current.id, `${job.marker}\n`, ""); setError(tr("common.text3", job.name, failure.message)); })
        .finally(() => setUploads((value) => value.filter((item) => item.key !== job.key)));
    }
  }

  function onPaste(event) {
    const data = event.clipboardData;
    const pasted = [...(data?.files || [])];
    if (!pasted.length || (data.getData("text/plain") && !pasted.every((file) => /^image\//.test(file.type)))) return;
    event.preventDefault();
    attach(pasted);
  }

  const dragFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");

  const openLink = useCallback((target) => {
    if (target.kind === "note") { flush(); setSelectedId(target.id); return; }
    if (target.kind === "session") { onOpenSession?.(target.id); return; }
    try { sessionStorage.setItem("noyau-target-todo", JSON.stringify({ id: target.id })); } catch {}
    window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id: target.id } }));
  }, [flush, onOpenSession]);
  const linkLabels = useMemo(() => ({ note: tr("notes.openNote"), session: tr("notes.openThread"), todo: tr("notes.openTask") }), []);

  // Keyboard: N new note, / search, J/K next/previous note, Ctrl+E preview, Ctrl+S save.
  useEffect(() => {
    function key(event) {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s" && note) { event.preventDefault(); flush(); return; }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "e" && note) { event.preventDefault(); if (format === "rich") setFormat("markdown"); else setMode((value) => (value === "preview" ? "edit" : "preview")); return; }
      if (mod || event.altKey || typing(event.target) || document.querySelector(".ny-modal-layer, .palette-backdrop")) return;
      if (event.key === "n" || event.key === "N") { event.preventDefault(); create(); }
      else if (event.key === "/") { event.preventDefault(); search.current?.focus(); }
      else if (event.key === "j" || event.key === "k") {
        const ids = data.notes.map((item) => item.id);
        if (!ids.length) return;
        const index = ids.indexOf(selectedId);
        const next = event.key === "j" ? Math.min(index + 1, ids.length - 1) : Math.max(index - 1, 0);
        flush();
        setSelectedId(ids[index < 0 ? 0 : next]);
      } else if (event.key === "Escape" && phone && selectedId) { flush(); setSelectedId(null); }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const profileName = (id) => (id === profileId ? tr("notes.you") : profiles.find((profile) => profile.id === id)?.name || id);
  const notebookOf = (id) => notebooks.find((notebook) => notebook.id === id);
  const readOnly = !note || note.access === "read" || Boolean(note.trashedAt);
  const personal = notebooks.filter((notebook) => !notebook.projectId);
  const projectBooks = notebooks.filter((notebook) => notebook.projectId);
  const projectsWithout = projects.filter((project) => !projectBooks.some((notebook) => notebook.projectId === project.id));
  const pick = (next) => { flush(); setScope(next); if (single) setSelectedId(null); };
  const isScope = (kind, id) => scope.kind === kind && (id === undefined || scope.id === id);

  async function openProjectNotebook(projectId) {
    try {
      const { notebook } = await api("/api/notes/notebooks", { method: "POST", body: JSON.stringify({ projectId }) });
      await refresh();
      setScope({ kind: "notebook", id: notebook.id });
    } catch (failure) { setError(failure.message); }
  }

  // Until the first listing, the rail is a placeholder: its groups depend on the data and would push each other down.
  const rail = !loaded ? <nav className="nyn-rail" aria-label={tr("notes.notebooks")}><Skeleton kind="nav" count={8} className="nyn-rail-skeleton" label={tr("notes.loadingNotes")}/></nav> : <nav className="nyn-rail" aria-label={tr("notes.notebooks")}>
    <div className="nyn-rail-group">
      <button type="button" aria-current={isScope("all") || undefined} onClick={() => pick({ kind: "all" })}><AppIcon name="note" size={15}/><span>{tr("notes.allNotes")}</span></button>
      <button type="button" aria-current={isScope("pinned") || undefined} onClick={() => pick({ kind: "pinned" })}><AppIcon name="pin" size={15}/><span>{tr("notes.pinnedFemininePlural")}</span></button>
    </div>
    <div className="nyn-rail-group">
      <h4>{tr("notes.notebooks")}<button type="button" className="nyn-icon" aria-label={tr("notes.newNotebook")} title={tr("notes.newNotebook")} onClick={() => setNewNotebook("")}><AppIcon name="plus" size={13}/></button></h4>
      {personal.map((notebook) => <div className="nyn-rail-row" key={notebook.id}>
        <button type="button" aria-current={isScope("notebook", notebook.id) || undefined} onClick={() => pick({ kind: "notebook", id: notebook.id })}><i className={`nyn-dot nyn-dot-${notebook.color}`}/><span>{notebookName(notebook)}</span>{notebook.sharing?.mode !== "private" && !notebook.personal && <AppIcon name="people" size={12}/>}<small>{notebook.count}</small></button>
        {notebook.access === "owner" && !notebook.personal && <span className="nyn-rail-actions">
          <button type="button" className="nyn-icon" aria-label={tr("common.share2", notebook.name)} title={tr("common.share")} onClick={() => setSharing({ type: "notebook", target: notebook })}><AppIcon name="share" size={12}/></button>
          <button type="button" className="nyn-icon" aria-label={tr("common.delete3", notebook.name)} title={tr("common.delete")} onClick={() => removeNotebook(notebook)}><AppIcon name="trash" size={12}/></button>
        </span>}
      </div>)}
      {newNotebook !== null && <form className="nyn-rail-new" onSubmit={(event) => { event.preventDefault(); if (newNotebook.trim()) createNotebook(newNotebook.trim()); }}>
        <input autoFocus value={newNotebook} onChange={(event) => setNewNotebook(event.target.value)} onBlur={() => { if (!newNotebook.trim()) setNewNotebook(null); }} onKeyDown={(event) => { if (event.key === "Escape") setNewNotebook(null); }} placeholder={tr("notes.notebookName")} aria-label={tr("notes.notebookName")} maxLength={80}/>
      </form>}
    </div>
    {(projectBooks.length > 0 || projectsWithout.length > 0) && <div className="nyn-rail-group">
      <h4>{tr("common.projects")}</h4>
      {projectBooks.map((notebook) => <button type="button" key={notebook.id} aria-current={isScope("notebook", notebook.id) || undefined} onClick={() => pick({ kind: "notebook", id: notebook.id })}><AppIcon name="folder" size={14}/><span>{notebook.name}</span><small>{notebook.count}</small></button>)}
      {projectsWithout.slice(0, 8).map((project) => <button type="button" key={project.id} className="nyn-rail-ghost" onClick={() => openProjectNotebook(project.id)}><AppIcon name="folder" size={14}/><span>{project.name}</span><small>+</small></button>)}
    </div>}
    {data.folders.length > 0 && <div className="nyn-rail-group">
      <h4>{tr("notes.folders")}</h4>
      {data.folders.map((folder) => <button type="button" key={folder} style={{ "--depth": folder.split("/").length - 1 }} className="nyn-folder" aria-current={isScope("folder", folder) || undefined} onClick={() => pick({ kind: "folder", id: folder, notebook: currentNotebook?.id })}><AppIcon name="folder" size={13}/><span>{folder.split("/").at(-1)}</span></button>)}
    </div>}
    {data.tags.length > 0 && <div className="nyn-rail-group">
      <h4>{tr("notes.tags")}</h4>
      <div className="nyn-tags">{data.tags.slice(0, 40).map((tag) => <button type="button" key={tag.name} aria-current={isScope("tag", tag.name) || undefined} onClick={() => pick({ kind: "tag", id: tag.name })}>#{tag.name}<small>{tag.count}</small></button>)}</div>
    </div>}
    <div className="nyn-rail-group nyn-rail-end">
      <button type="button" aria-current={isScope("trash") || undefined} onClick={() => pick({ kind: "trash" })}><AppIcon name="trash" size={15}/><span>{tr("common.trash")}</span>{data.trashCount > 0 && <small>{data.trashCount}</small>}</button>
      <button type="button" onClick={() => setSyncing({ tab: "markdown" })}><AppIcon name="swap" size={15}/><span>{tr("notes.importExport")}</span></button>
    </div>
  </nav>;

  const phoneScopes = <div className="nyn-scopes" role="tablist" aria-label={tr("notes.notebooks")}>
    {[[{ kind: "all" }, tr("notes.allFemininePlural")], [{ kind: "pinned" }, tr("notes.pinnedFemininePlural")], ...notebooks.map((notebook) => [{ kind: "notebook", id: notebook.id }, notebookName(notebook)]), ...data.tags.slice(0, 12).map((tag) => [{ kind: "tag", id: tag.name }, `#${tag.name}`]), [{ kind: "trash" }, tr("common.trash")]].map(([value, label]) =>
      <button type="button" role="tab" key={`${value.kind}-${value.id || ""}`} aria-selected={isScope(value.kind, value.id)} onClick={() => pick(value)}>{label}</button>)}
  </div>;

  const list = <section className="nyn-list" aria-label={tr("common.notes")}>
    <header className="nyn-list-head">
      <div className="nyn-search"><AppIcon name="search" size={14}/><input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { setQuery(""); event.currentTarget.blur(); } if (event.key === "Enter" && data.notes[0]) setSelectedId(data.notes[0].id); }} placeholder={tr("notes.searchNotes")} aria-label={tr("notes.searchNotes")}/>{!phone && <kbd>/</kbd>}</div>
      <div className="nyn-list-title">
        <div><h2>{scopeTitle(scope, notebooks)}</h2><small>{!loaded ? <SkeletonBar w="64px" h={10} className="nyn-count-skeleton"/> : trPlural(data.total, ...(query.trim() ? ["{0} match", "{0} matches"] : ["{0} note", "{0} notes"])).replace("{0}", data.total)}{currentNotebook && currentNotebook.sharing?.mode !== "private" ? ` · ${sharingLabel(currentNotebook.sharing)}` : ""}{currentNotebook?.access === "read" ? ` · ${tr("notes.readOnly")}` : ""}</small></div>
        {phone && <button type="button" className="nyn-icon" aria-label={tr("notes.importExport")} onClick={() => setSyncing({ tab: "markdown" })}><AppIcon name="swap" size={16}/></button>}
        {canCreate && <button type="button" className="nyn-new" onClick={create} title={tr("notes.newNoteN")}><AppIcon name="plus" size={14}/><span>{tr("notes.newNote")}</span></button>}
      </div>
    </header>
    {phone && phoneScopes}
    {error && <p className="nyn-error" role="alert">{error}<button type="button" className="nyn-icon" aria-label={tr("common.close")} onClick={() => setError("")}><AppIcon name="close" size={12}/></button></p>}
    {!loaded ? <Skeleton kind="list" count={5} className="nyn-items-skeleton" label={tr("notes.loadingNotes")}/> : <ul className="nyn-items">
      {data.notes.map((item) => <SwipeRow as="li" key={item.id} data-note={item.id} disabled={!phone || Boolean(item.trashedAt) || item.access === "read"}
        leading={{ label: item.pinned ? tr("common.unpin") : tr("common.pin"), icon: "pin", tone: "accent", onAction: () => togglePin(item) }}
        trailing={{ label: tr("common.trash"), icon: "trash", tone: "danger", dismiss: true, onAction: () => remove(item) }}>
        <button type="button" className="nyn-item" aria-current={item.id === selectedId || undefined} onClick={() => { flush(); setSelectedId(item.id); }}>
          <span className="nyn-item-top"><b>{item.title || tr("common.untitled")}</b>{item.pinned && <AppIcon name="pin" size={12}/>}</span>
          {item.matchFile && <span className="nyn-item-file" title={tr("notes.foundAttachment", item.matchFile)}><AppIcon name="paperclip" size={11}/><span>{tr("notes.found", item.matchFile)}</span></span>}
          {item.snippet ? <span className="nyn-item-snippet">{item.snippet}</span> : <span className="nyn-item-snippet nyn-muted">{tr("notes.emptyNote")}</span>}
          <span className="nyn-item-meta"><time>{relativeDate(item.trashedAt || item.updatedAt)}</time>{item.remindAt && !item.trashedAt && <span className="nyn-item-remind" title={tr("common.reminder", upcomingDate(item.remindAt))}><AppIcon name="bell" size={11}/>{upcomingDate(item.remindAt)}</span>}{scope.kind !== "notebook" && <span>{notebookName(notebookOf(item.notebookId))}</span>}{item.shared && <span>{tr("notes.sharedFeminine")}</span>}{item.origin && <span className="nyn-item-origin" title={tr("notes.imported", ORIGINS[item.origin] || item.origin)}>{ORIGINS[item.origin] || item.origin}</span>}{item.ownerId !== profileId && <span>{profileName(item.ownerId)}</span>}{item.tags.slice(0, 3).map((tag) => <span key={tag} className="nyn-tag">#{tag}</span>)}</span>
        </button>
      </SwipeRow>)}
    </ul>}
    {loaded && !data.notes.length && <div className="nyn-empty">
      <AppIcon name={scope.kind === "trash" ? "trash" : "note"} size={22}/>
      <p>{query.trim() ? tr("notes.noMatchingNote") : scope.kind === "trash" ? tr("notes.trashEmptyDeletedNotesStay") : tr("notes.noNotesHereYet")}</p>
      {!query.trim() && canCreate && <button type="button" className="nyn-new" onClick={create}><AppIcon name="plus" size={14}/><span>{tr("notes.newNote")}</span></button>}
      {query.trim() && <small>{tr("notes.tipExactPhraseTagName")}</small>}
    </div>}
  </section>;

  const saveText = { saved: tr("common.saved"), dirty: tr("common.modified"), saving: tr("common.saving"), error: tr("notes.notSaved"), conflict: tr("common.conflict") }[save];
  const notebook = note && notebookOf(note.notebookId);
  const linkPicker = note && <LinkPicker loadTodos={loadTodos} sessions={sessions} notes={data.notes.filter((item) => item.id !== note.id)} onPick={insertLink} onClose={() => { setPicker(false); if (format === "rich") rich.current?.focus(); else editor.current?.focus(); }}/>;
  const editorPane = note && draft ? <section className="nyn-editor" aria-label={tr("common.note")}>
    <header className="nyn-editor-bar">
      {single && <button type="button" className="nyn-back" onClick={() => { flush(); setSelectedId(null); }} aria-label={tr("notes.backNotes")}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 6-6 6 6 6" /></svg><span>{tr("common.notes")}</span></button>}
      <span className="nyn-crumb">{notebook && <><i className={`nyn-dot nyn-dot-${notebook.color}`}/>{notebookName(notebook)}</>}{note.folder && <> / {note.folder}</>}</span>
      <span className={`nyn-save nyn-save-${save}${note.trashedAt || readOnly ? " nyn-save-label" : ""}`} role="status" title={note.trashedAt || readOnly ? undefined : saveText}>{note.trashedAt ? tr("notes.trash") : readOnly ? tr("common.readOnly") : saveText}</span>
      {!phone && !readOnly && <div className="nyn-seg" role="tablist" aria-label={tr("common.view")}>
        {[["rich", tr("notes.visual")], ["edit", tr("common.markdown")], ["split", tr("common.sideSide")], ["preview", tr("common.preview")]].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={(format === "rich" ? "rich" : mode) === id} onClick={() => { if (id === "rich") setFormat("rich"); else { setFormat("markdown"); setMode(id); } }} title={id === "edit" ? tr("notes.ctrlE") : undefined}>{label}</button>)}
      </div>}
      {!phone && !readOnly && <button type="button" className="nyn-icon nyn-ai-toggle" aria-pressed={aiOpen} aria-label={tr("notes.askAi")} title={tr("notes.askAi")} onClick={() => setAiOpen((value) => !value)}><AppIcon name="sparkle" size={15}/></button>}
      {!note.trashedAt && <ReminderButton api={api} kind="note" id={note.id} title={draft.title} remindAt={note.remindAt} className="nyn-icon" {...(phone ? { open: reminderOpen, onOpenChange: setReminderOpen, hideButton: true } : {})} onChange={(remindAt) => { setNote((current) => (current?.id === note.id ? { ...current, remindAt } : current)); setData((current) => ({ ...current, notes: current.notes.map((item) => (item.id === note.id ? { ...item, remindAt } : item)) })); }}/>}
      {!note.trashedAt && <button type="button" className="nyn-icon" aria-pressed={note.pinned} aria-label={note.pinned ? tr("common.unpin") : tr("common.pin")} title={note.pinned ? tr("common.unpin") : tr("common.pin")} onClick={() => patch({ pinned: !note.pinned })}><AppIcon name="pin" size={15}/></button>}
      {!phone && note.ownerId === profileId && !note.trashedAt && <button type="button" className="nyn-icon" aria-label={tr("notes.shareNote")} title={`${tr("common.share")} · ${sharingLabel(note.sharing)}`} onClick={() => setSharing({ type: "note", target: note })}><AppIcon name={note.sharing?.mode === "private" ? "lock" : "people"} size={15}/></button>}
      {!phone && (note.trashedAt ? <>
        {note.access !== "read" && <button type="button" className="nyn-text-btn" onClick={restore}>{tr("common.restore")}</button>}
        {note.access !== "read" && <button type="button" className="nyn-text-btn nyn-danger" onClick={async () => { if (await noyauConfirm(tr("notes.deleteNotePermanently"), { tone: "danger", confirmLabel: tr("common.deletePermanently") })) remove(); }}>{tr("common.deletePermanently")}</button>}
      </> : note.access !== "read" && <button type="button" className="nyn-icon" aria-label={tr("common.moveTrash")} title={tr("common.moveTrash")} onClick={() => remove()}><AppIcon name="trash" size={15}/></button>)}
      {phone && note.trashedAt && note.access !== "read" && <button type="button" className="nyn-text-btn" onClick={restore}>{tr("common.restore")}</button>}
      {phone && <MoreMenu items={[
        ...(!readOnly ? [{ icon: "sparkle", label: tr("notes.askAi"), hint: tr("notes.fixChecklistSummarize"), run: () => setAiOpen(true) }] : []),
        ...(!readOnly ? [{ icon: "share", label: tr("notes.linkThreadTask"), run: () => setPicker(true) }, { icon: "tag", label: tr("common.details"), hint: tr("notes.notebookTagsFolder"), run: () => setDetails(true) }, { icon: "code", label: format === "rich" ? tr("notes.showMarkdown") : tr("notes.visualEditor"), run: () => { setFormat(format === "rich" ? "markdown" : "rich"); setMode("edit"); } }] : []),
        ...(!note.trashedAt ? [{ icon: "bell", label: note.remindAt ? tr("common.reminder", upcomingDate(note.remindAt)) : tr("common.addReminder"), run: () => setReminderOpen(true) }] : []),
        ...(note.ownerId === profileId && !note.trashedAt ? [{ icon: note.sharing?.mode === "private" ? "lock" : "people", label: tr("notes.shareNote"), hint: sharingLabel(note.sharing), run: () => setSharing({ type: "note", target: note }) }] : []),
        ...(note.access !== "read" ? [note.trashedAt
          ? { icon: "trash", label: tr("common.deletePermanently"), danger: true, run: async () => { if (await noyauConfirm(tr("notes.deleteNotePermanently"), { tone: "danger", confirmLabel: tr("common.deletePermanently") })) remove(); } }
          : { icon: "trash", label: tr("common.moveTrash"), danger: true, run: () => remove() }] : []),
      ]}/>}
    </header>
    {conflict && <div className="nyn-conflict" role="alert">
      <span>{tr("notes.editedNoteWhileWereWriting", profileName(conflict.updatedBy))}</span>
      <button type="button" onClick={() => { setNote(conflict); setConflict(null); setSave("dirty"); latest.current.note = conflict; flush(); }}>{tr("notes.keepMine")}</button>
      <button type="button" onClick={() => { setNote(conflict); setDraft({ title: conflict.title, body: conflict.body, tags: conflict.tags.join(", "), folder: conflict.folder }); setConflict(null); setSave("saved"); }}>{tr("notes.takeTheirs")}</button>
    </div>}
    <div className="nyn-editor-scroll">
      <input ref={titleInput} className="nyn-title" value={draft.title} readOnly={readOnly} onChange={(event) => edit({ title: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (format === "rich" && !readOnly) { if (rich.current?.editor) rich.current.focus("start"); else { pendingRichFocus.current = "start"; if (focusProxy.current) { focusProxy.current.value = ""; focusProxy.current.focus({ preventScroll: true }); } } } else editor.current?.focus(); } }} placeholder={tr("notes.title")} aria-label={tr("notes.title")} maxLength={200}/>
      <button type="button" className="nyn-details-toggle" aria-expanded={details} onClick={() => setDetails((value) => !value)}>
        <AppIcon name="tag" size={12}/>
        <span>{[notebook && notebookName(notebook), ...draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean).map((tag) => `#${tag}`), draft.folder].filter(Boolean).join(" · ") || tr("common.details")}</span>
        <i aria-hidden="true">{details ? "▴" : "▾"}</i>
      </button>
      {details && <div className="nyn-fields">
        <label><AppIcon name="tag" size={13}/><input value={draft.tags} readOnly={readOnly} onChange={(event) => edit({ tags: event.target.value })} placeholder={tr("notes.tagsCommaSeparated")} aria-label={tr("notes.tags")}/></label>
        <label><AppIcon name="folder" size={13}/><input value={draft.folder} readOnly={readOnly} onChange={(event) => edit({ folder: event.target.value })} placeholder={tr("notes.folderEGMeetings2026")} aria-label={tr("common.folder")} list="nyn-folders"/></label>
        <datalist id="nyn-folders">{data.folders.map((folder) => <option key={folder} value={folder}/>)}</datalist>
        {!readOnly && note.ownerId === profileId && <label><AppIcon name="note" size={13}/><select value={note.notebookId} onChange={(event) => patch({ notebookId: event.target.value })} aria-label={tr("common.notebook")}>{notebooks.filter((item) => item.access !== "read").map((item) => <option key={item.id} value={item.id}>{notebookName(item)}</option>)}</select></label>}
      </div>}
      {!readOnly && <>
        <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={(event) => { attach(event.target.files); event.target.value = ""; }}/>
        <input ref={fileInput} type="file" multiple hidden onChange={(event) => { attach(event.target.files); event.target.value = ""; }}/>
      </>}
      {aiOpen && !readOnly && <NoteAi key={note.id} api={api} noteId={note.id} title={draft.title} body={draft.body} phone={phone} onApply={(body) => edit({ body })} onClose={() => setAiOpen(false)}/>}
      {uploads.length > 0 && <ul className="nyn-uploads" aria-live="polite">{uploads.map((item) => <li key={item.key}>
        <AppIcon name="paperclip" size={12}/><span>{item.name}</span>
        <span className="nyn-upload-bar" role="progressbar" aria-label={tr("notes.uploading", item.name)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)}><i style={{ width: `${Math.max(4, item.progress * 100)}%` }}/></span>
      </li>)}</ul>}
      {picker && !readOnly && format === "rich" && <div className="nyn-picker-anchor nyn-picker-rich">{linkPicker}</div>}
      {readOnly ? <div className="nyn-body nyn-body-preview"><div className="nyn-preview" aria-label={tr("common.preview")}><Preview body={draft.body} onLink={openLink} labels={linkLabels}/></div></div>
        : format === "rich" ? <div className="nyn-body nyn-body-rich">
          <Suspense fallback={<NoyauLoading deferred size={32} className="nyn-rich-loading"/>}>
            <RichEditor key={note.id} ref={rich} onReady={() => { if (!pendingRichFocus.current) return; rich.current?.focus(pendingRichFocus.current); pendingRichFocus.current = null; const typed = focusProxy.current?.value || ""; if (focusProxy.current) focusProxy.current.value = ""; if (typed) rich.current?.editor?.chain().focus().insertContent(typed).run(); }} value={draft.body} onChange={(body) => edit({ body })} placeholder={tr("notes.writeLinksThreadTask")}
              onOpenLink={openLink} sessions={sessions} notes={data.notes.filter((item) => item.id !== note.id)} loadTodos={loadTodos}
              onFiles={attach} onLinkRequest={() => setPicker((value) => !value)} onImage={() => imageInput.current?.click()} onFile={() => fileInput.current?.click()}/>
          </Suspense>
        </div>
        : <div className={`nyn-body nyn-body-${phone && mode !== "edit" ? "edit" : mode}`}>
          {mode !== "preview" && <div className={`nyn-write${dragging ? " nyn-dropping" : ""}`}
            onDragEnter={(event) => { if (dragFiles(event)) { event.preventDefault(); setDragging(true); } }}
            onDragOver={(event) => { if (dragFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
            onDrop={(event) => { if (!dragFiles(event)) return; event.preventDefault(); setDragging(false); const area = editor.current; if (area && document.caretPositionFromPoint) { const spot = document.caretPositionFromPoint(event.clientX, event.clientY); if (spot?.offsetNode === area) area.setSelectionRange(spot.offset, spot.offset); } attach(event.dataTransfer.files); }}>
            <div className="nyn-toolbar" role="toolbar" aria-label={tr("common.formatting")}>
              {[["H", "## ", tr("notes.sectionHeading")], ["•", "- ", tr("common.list")], ["☐", "- [ ] ", tr("notes.checkbox")], ["❝", "> ", tr("common.quote")], ["</>", "`", tr("common.code")]].map(([label, text, hint]) => <button type="button" key={hint} aria-label={hint} title={hint} onClick={() => insert(text)}>{label}</button>)}
              <span className="nyn-toolbar-sep"/>
              <button type="button" className="nyn-tool-icon" aria-label={tr("notes.insertImage")} title={tr("notes.insertImage")} onClick={() => imageInput.current?.click()}><AppIcon name="image" size={14}/></button>
              <button type="button" className="nyn-tool-icon" aria-label={tr("notes.attachFile")} title={tr("notes.attachFilePasteDragDrop")} onClick={() => fileInput.current?.click()}><AppIcon name="paperclip" size={14}/></button>
              <span className="nyn-toolbar-sep"/>
              <div className="nyn-picker-anchor"><button type="button" className="nyn-link-btn" aria-expanded={picker} onClick={() => setPicker((value) => !value)}><AppIcon name="share" size={13}/>{tr("notes.linkThreadTask")}</button>
                {picker && linkPicker}
              </div>
            </div>
            {dragging && <div className="nyn-drop-hint" aria-hidden="true"><AppIcon name="download" size={18}/>{tr("notes.dropAttachNote")}</div>}
            <textarea ref={editor} value={draft.body} onPaste={onPaste} onChange={(event) => edit({ body: event.target.value })} placeholder={tr("notes.writeMarkdownHeadingListCheckbox")} aria-label={tr("common.content")} spellCheck/>
          </div>}
          {mode !== "edit" && !phone && <div className="nyn-preview" aria-label={tr("common.preview")}><Preview body={draft.body} onLink={openLink} labels={linkLabels}/></div>}
        </div>}
      <footer className="nyn-meta">
        <span>{tr("notes.edited", relativeDate(note.updatedAt), note.via || profileName(note.updatedBy))}</span>
        {note.ownerId !== profileId && <span>{tr("notes.sNote", profileName(note.ownerId))}</span>}
        {note.backlinks?.length > 0 && <span className="nyn-backlinks">{tr("notes.mentioned")} {note.backlinks.map((link) => <button type="button" key={link.id} className="nyn-chip nyn-chip-note" onClick={() => openLink({ kind: "note", id: link.id })}><AppIcon name="note" size={12}/>{link.title || tr("common.untitled")}</button>)}</span>}
      </footer>
    </div>
  </section> : <section className="nyn-editor nyn-editor-empty" aria-label={tr("common.note")}>
    <div><AppIcon name="note" size={26}/><p>{tr("notes.pickNoteCreateOne")}</p><p className="nyn-keys"><kbd>N</kbd> {tr("notes.newNote2")} <kbd>/</kbd> {tr("notes.search2")} <kbd>J</kbd><kbd>K</kbd> {tr("notes.browse")} <kbd>Ctrl E</kbd> {tr("common.markdown")}</p></div>
  </section>;

  return <div ref={root} className={`nyn ${phone ? "nyn-phone" : ""}${embedded ? " nyn-embedded" : ""}`} style={height ? { height } : undefined}>
    {!single && rail}
    {(!single || !selectedId) && list}
    {(!single || selectedId) && editorPane}
    {sharing && <ShareDialog api={api} kindLabel={sharing.type === "note" ? tr("common.note") : tr("common.notebook")} privateHint={tr("notes.onlyPeopleWhoCanOpen")} defaultAccess="write" title={sharing.type === "note" ? (sharing.target.title || tr("common.untitled")) : sharing.target.name} sharing={sharing.target.sharing} ownerId={profileId}
      onSave={async (value) => { if (sharing.type === "note") await patch({ sharing: value }); else await shareNotebook(sharing.target, value); }} onClose={() => setSharing(null)}/>}
    {toast && <div className="nyn-toast" role="status">
      <span>{toast.text}</span>
      {toast.undo && <button type="button" onClick={() => undoTrash(toast.undo)}>{tr("common.cancel")}</button>}
    </div>}
    <input ref={focusProxy} className="nyn-focus-proxy" aria-hidden="true" tabIndex={-1} autoComplete="off"/>
    {syncing && <NotesSyncDialog api={api} notebooks={notebooks} defaultNotebook={currentNotebook?.id} initial={syncing.tab} flash={syncing.flash} onImported={refresh} onClose={() => setSyncing(null)}/>}
  </div>;
}
