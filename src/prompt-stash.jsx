// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LOCALE } from "./i18n.js";
import { PROMPT_STASH_KEY, PROMPT_STASH_LIMIT, readStash, writeStash, stashPrompt, unstash, stashTitle } from "../shared/prompt-stash.js";
import { tagMatches } from "../shared/tag-autocomplete.js";
import "./prompt-stash.css";

const storage = () => (typeof window === "undefined" ? null : window.localStorage);

function ago(at) {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return tr("à l'instant");
  if (minutes < 60) return tr("il y a {0} min", minutes);
  const hours = Math.round(minutes / 60);
  return hours < 24 ? tr("il y a {0} h", hours) : new Date(at).toLocaleDateString(LOCALE);
}

// Réserve de prompts du compositeur : Ctrl/Cmd+S met le brouillon de côté, ou le reprend si le compositeur est vide.
// button=false keeps the shortcut when the bar hides the stash; shortcut=false avoids a second listener in the tools sheet.
export function PromptStash({ formRef, draft, attachments, uploading, origin, onRestore, onStashed, button = true, shortcut = true }) {
  const [list, setList] = useState(() => readStash(storage()));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const [place, setPlace] = useState(null);
  const menuRef = useRef(null);
  const state = useRef({});
  state.current = { list, draft, attachments, uploading, origin, open };
  const empty = !draft.trim() && !attachments.length;

  useEffect(() => {
    const sync = (event) => { if (event.key === PROMPT_STASH_KEY) setList(readStash(storage())); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const save = (next) => { setList(next); writeStash(storage(), next); };
  function restore(entry) {
    save(unstash(readStash(storage()), entry.id));
    setOpen(false);
    onRestore(entry);
  }
  function remove(entry) { save(unstash(readStash(storage()), entry.id)); }
  function stashNow() {
    const current = state.current;
    if (current.uploading) { setNotice(tr("Attends la fin de l'envoi des fichiers avant de mettre de côté.")); return; }
    const result = stashPrompt(readStash(storage()), { text: current.draft, attachments: current.attachments, origin: current.origin });
    if (result.reason === "full") { setNotice(tr("Réserve pleine ({0}) : reprends ou supprime un prompt d'abord.", PROMPT_STASH_LIMIT)); return; }
    if (!result.entry) return;
    save(result.list);
    onStashed();
    setNotice(tr("Mis de côté · {0} en réserve", result.list.length));
  }

  useEffect(() => {
    if (!shortcut) return undefined;
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return;
      const inside = formRef.current?.contains(event.target) || event.target === document.body;
      if (!inside) return;
      event.preventDefault();
      const current = state.current;
      if (current.draft.trim() || current.attachments.length) { stashNow(); return; }
      const fresh = readStash(storage());
      setList(fresh);
      if (!fresh.length) setNotice(tr("Réserve vide : Ctrl+S met le brouillon en cours de côté."));
      else if (fresh.length === 1) restore(fresh[0]);
      else setOpen((value) => !value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const results = useMemo(() => list.filter((entry) => !query || tagMatches(`${entry.text} ${entry.origin} ${(entry.attachments || []).map((file) => file.name).join(" ")}`, query)), [list, query]);
  useEffect(() => { setIndex(0); }, [query, open]);
  useEffect(() => { if (!open) setQuery(""); }, [open]);
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const box = formRef.current?.getBoundingClientRect();
    if (box) setPlace({ left: Math.max(8, box.left), width: Math.min(560, box.width, window.innerWidth - 16), bottom: window.innerHeight - box.top + 8 });
  }, [open, formRef]);
  useEffect(() => {
    if (place) menuRef.current?.querySelector("input")?.focus();
  }, [place]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!menuRef.current?.contains(event.target) && !event.target.closest?.(".prompt-stash-button")) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const onMenuKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); formRef.current?.querySelector("textarea")?.focus(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setIndex((value) => (value + (event.key === "ArrowDown" ? 1 : -1) + results.length) % Math.max(1, results.length)); return; }
    const chosen = results[Math.min(index, results.length - 1)];
    if (event.key === "Enter" && chosen) { event.preventDefault(); restore(chosen); return; }
    if (event.key === "Delete" && event.shiftKey && chosen) { event.preventDefault(); remove(chosen); }
  };

  const showButton = button && (list.length > 0 || !empty);
  return <>
    {showButton && <button type="button" className={`agent-chat-tool prompt-stash-button${list.length ? " has-items" : ""}`} aria-haspopup="dialog" aria-expanded={open}
      aria-label={empty ? tr("Réserve de prompts ({0})", list.length) : tr("Mettre de côté")}
      title={empty ? `${tr("Réserve de prompts ({0})", list.length)} (Ctrl+S)` : `${tr("Mettre le brouillon de côté")} (Ctrl+S)`}
      onClick={() => (empty ? setOpen((value) => !value) : stashNow())}>
      <AppIcon name="archive" size={17}/>{list.length > 0 && <span className="prompt-stash-count">{list.length}</span>}<span className="agent-chat-tool-label">{empty ? tr("Réserve") : tr("Mettre de côté")}</span>
    </button>}
    {notice && <span className="prompt-stash-notice" role="status">{notice}</span>}
    {open && createPortal(<div ref={menuRef} className="prompt-stash-menu" role="dialog" aria-label={tr("Réserve de prompts")} onKeyDown={onMenuKey}
      style={place ? { left: place.left, width: place.width, bottom: place.bottom } : { visibility: "hidden" }}>
      <header><strong>{tr("Réserve de prompts")}</strong><small>{tr("{0} sur {1}", list.length, PROMPT_STASH_LIMIT)}</small></header>
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Chercher dans la réserve")} aria-label={tr("Chercher dans la réserve")}/>
      <div className="prompt-stash-list" role="listbox" aria-label={tr("Prompts mis de côté")}>
        {results.map((entry, position) => <div key={entry.id} role="option" aria-selected={position === index} className="prompt-stash-item" onMouseEnter={() => setIndex(position)}>
          <button type="button" className="prompt-stash-restore" onClick={() => restore(entry)}>
            <strong>{stashTitle(entry)}</strong>
            <small>{[entry.origin, ago(entry.at), entry.attachments?.length ? trCount(entry.attachments.length, "{0} pièce jointe", "{0} pièces jointes") : ""].filter(Boolean).join(" · ")}</small>
          </button>
          <button type="button" className="prompt-stash-remove" aria-label={tr("Supprimer de la réserve")} title={`${tr("Supprimer de la réserve")} (Maj+Suppr)`} onClick={() => remove(entry)}><AppIcon name="trash" size={14}/></button>
        </div>)}
        {!results.length && <p className="prompt-stash-empty">{list.length ? tr("Aucun prompt ne correspond.") : tr("Réserve vide : Ctrl+S met le brouillon en cours de côté.")}</p>}
      </div>
      <footer>{tr("Entrée reprend · Maj+Suppr supprime · Échap ferme")}</footer>
    </div>, document.body)}
  </>;
}
