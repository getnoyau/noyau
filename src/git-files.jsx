// SPDX-License-Identifier: AGPL-3.0-only
// Visionneuse et éditeur de fichiers du dépôt: recherche de fichier, révision, commentaires de lignes, enregistrement protégé.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { languageFromPath, segmentLine, tokenize } from "./git-utils.js";
import { noyauConfirm } from "./dialog-host.jsx";

function Picker({ files, current, onPick }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return files.slice(0, 200);
    const parts = needle.split(/\s+/);
    return files.filter((path) => parts.every((part) => path.toLowerCase().includes(part))).sort((a, b) => Number(!a.toLowerCase().split("/").pop().includes(parts[0])) - Number(!b.toLowerCase().split("/").pop().includes(parts[0])) || a.length - b.length).slice(0, 200);
  }, [files, query]);
  useEffect(() => setActive(0), [query]);
  return (
    <div className="git-picker">
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Chercher un fichier")} aria-label={tr("Chercher un fichier")}
        onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(matches.length - 1, value + 1)); } if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); } if (event.key === "Enter" && matches[active]) onPick(matches[active]); }}/>
      <div className="git-picker-list" role="listbox" aria-label={tr("Fichiers du dépôt")}>
        {matches.map((path, index) => (
          <button key={path} type="button" role="option" aria-selected={path === current} className={`${path === current ? "current" : ""}${index === active ? " active" : ""}`} onClick={() => onPick(path)} title={path}>
            <b>{path.split("/").pop()}</b><small>{path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""}</small>
          </button>
        ))}
        {!matches.length && <p className="git-note">{tr("Aucun fichier.")}</p>}
      </div>
    </div>
  );
}

export function FileViewer({ api, base, path, onPath, refs = [], onComment, comments = [], onRemoveComment, wrap }) {
  const [files, setFiles] = useState(null);
  const [ref, setRef] = useState("");
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState(null);
  const [comment, setComment] = useState("");
  const [showPicker, setShowPicker] = useState(!path);
  const editor = useRef(null);

  useEffect(() => { api(`${base}/files`).then((value) => setFiles(value.files || [])).catch((failure) => setError(failure.message)); }, [api, base]);
  useEffect(() => {
    if (!path) { setFile(null); return; }
    let alive = true;
    setError(""); setNotice(""); setEditing(false); setSelection(null);
    api(`${base}/file?path=${encodeURIComponent(path)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}`).then((value) => { if (alive) { setFile(value); setDraft(value.content || ""); } }).catch((failure) => { if (alive) { setFile(null); setError(failure.message); } });
    return () => { alive = false; };
  }, [api, base, path, ref]);

  const lang = languageFromPath(path);
  const lines = useMemo(() => String(file?.content ?? "").replace(/\n$/, "").split("\n"), [file]);
  const dirty = editing && file && draft !== file.content;
  const save = async () => {
    setSaving(true); setError(""); setNotice("");
    try { const value = await api(`${base}/file`, { method: "PUT", body: JSON.stringify({ path, content: draft, version: file.version }) }); setFile({ ...file, ...value, content: draft }); setEditing(false); setNotice(tr("Enregistré.")); }
    catch (failure) { setError(failure.status === 409 || /modifié/i.test(failure.message) ? tr("Le fichier a changé sur le disque depuis l'ouverture (l'agent l'a peut-être modifié). Recharge-le avant d'enregistrer.") : failure.message); }
    finally { setSaving(false); }
  };
  const pick = (number, extend) => setSelection((current) => extend && current ? { start: Math.min(current.anchor, number), end: Math.max(current.anchor, number), anchor: current.anchor } : { start: number, end: number, anchor: number });
  const addComment = () => {
    if (!comment.trim() || !selection) return;
    onComment?.({ id: globalThis.crypto?.randomUUID?.() || String(Math.random()), file: path, side: "new", start: selection.start, end: selection.end, text: comment.trim(), code: lines.slice(selection.start - 1, selection.end).join("\n"), ref: ref || null });
    setComment(""); setSelection(null);
  };
  const fileComments = comments.filter((item) => item.file === path);

  return (
    <div className="git-viewer">
      <div className="git-viewer-bar">
        <button type="button" className="git-button" onClick={() => setShowPicker((value) => !value)} aria-expanded={showPicker}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          {path ? <span className="git-mono">{path}</span> : tr("Choisir un fichier")}
        </button>
        {path && <select className="git-select" value={ref} onChange={(event) => setRef(event.target.value)} aria-label={tr("Version du fichier")}>
          <option value="">{tr("Version actuelle")}</option>
          {refs.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>}
        <span className="git-spacer"/>
        {file && !file.binary && !file.readOnly && !editing && <button type="button" className="git-button" onClick={() => { setEditing(true); setDraft(file.content); setTimeout(() => editor.current?.focus(), 0); }}>{tr("Modifier")}</button>}
        {editing && <><button type="button" className="git-button" onClick={async () => { if (!dirty || await noyauConfirm(tr("Abandonner les modifications non enregistrées ?"), { tone: "danger", confirmLabel: tr("Abandonner") })) setEditing(false); }}>{tr("Annuler")}</button><button type="button" className="git-button primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? tr("Enregistrement…") : tr("Enregistrer")}</button></>}
      </div>
      {showPicker && files && <Picker files={files} current={path} onPick={(next) => { onPath(next); setShowPicker(false); }}/>}
      {error && <p className="git-error" role="alert">{error}</p>}
      {notice && <p className="git-ok" role="status">{notice}</p>}
      {file?.binary && <p className="git-note">{tr("Fichier binaire ({0} octets) : aperçu impossible.", file.size)}</p>}
      {file && !file.binary && (editing
        ? <textarea ref={editor} className="git-editor" spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "s") { event.preventDefault(); if (dirty) void save(); } }} aria-label={tr("Contenu de {0}", path)}/>
        : <div className={`git-code git-source${wrap ? " wrap" : ""}`}>
            {lines.map((text, index) => {
              const number = index + 1;
              const selected = selection && number >= selection.start && number <= selection.end;
              const notes = fileComments.filter((item) => item.end === number);
              return (
                <React.Fragment key={number}>
                  <div className={`git-row git-ctx${selected ? " selected" : ""}`}>
                    <button type="button" className="git-ln" disabled={!onComment} aria-label={tr("Commenter la ligne {0}", number)} onClick={(event) => pick(number, event.shiftKey)}>{number}</button>
                    <code>{segmentLine(text, { tokens: tokenize(text, lang) }).map((segment, key) => segment.cls ? <span key={key} className={segment.cls}>{segment.text}</span> : <React.Fragment key={key}>{segment.text}</React.Fragment>)}</code>
                  </div>
                  {notes.map((item) => <div key={item.id} className="git-inline"><div className="git-comment-note"><span className="git-comment-where">{item.start === item.end ? tr("Ligne {0}", item.start) : tr("Lignes {0}-{1}", item.start, item.end)}</span><p>{item.text}</p><button type="button" className="git-icon-button" aria-label={tr("Retirer la remarque")} onClick={() => onRemoveComment?.(item.id)}>×</button></div></div>)}
                  {selection && selection.end === number && <div className="git-inline"><div className="git-comment-form"><textarea autoFocus value={comment} onChange={(event) => setComment(event.target.value)} placeholder={tr("Remarque pour l'agent sur ces lignes")} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); addComment(); } if (event.key === "Escape") { event.stopPropagation(); setSelection(null); } }}/><div><small>{tr("Maj+clic sur un numéro pour étendre la plage")}</small><button type="button" className="git-button" onClick={() => setSelection(null)}>{tr("Annuler")}</button><button type="button" className="git-button primary" disabled={!comment.trim()} onClick={addComment}>{tr("Ajouter")}</button></div></div></div>}
                </React.Fragment>
              );
            })}
          </div>)}
      {!path && !showPicker && <p className="git-empty">{tr("Choisis un fichier à afficher.")}</p>}
    </div>
  );
}
