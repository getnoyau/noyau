// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { tr, LOCALE } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Modal } from "./ui/modal.jsx";
import "./agent-memory.css";

const MEMORY_LIMIT = 32000;

export function useMemoryUsage(session, api, memoryOpen) {
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    if (session.assistant === "shell") { setUsage(null); return; }
    let active = true;
    setUsage(null);
    const refresh = () => api(`/api/agent-tools/agents/${encodeURIComponent(session.agentId || session.id)}/memory/usage`)
      .then((data) => { if (active) setUsage(data); })
      .catch(() => { if (active) setUsage(null); });
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [api, session.id, session.agentId, session.assistant, memoryOpen]);
  if (!usage || usage.used < usage.limit * 0.9) return null;
  return usage.used >= usage.limit ? "full" : "near";
}

export function MemoryWarning({ session, api, onOpen, memoryOpen }) {
  const state = useMemoryUsage(session, api, memoryOpen);
  if (!state) return null;
  const label = state === "full" ? tr("Mémoire pleine") : tr("Mémoire bientôt pleine");
  // Icône seule dans l'en-tête : le libellé long écrasait le nom de l'agent ; il reste en infobulle et pour les lecteurs d'écran.
  return <button type="button" className={`memory-warning ${state}`} onClick={onOpen} aria-label={`${label} · ${tr("Ouvrir la mémoire commune")}`} title={`${label} · ${tr("Ouvrir la mémoire commune")}`}>
    <AppIcon name="memory" size={17}/><i aria-hidden="true" />
  </button>;
}

export default function AgentMemory({ session, api, onClose }) {
  const [state, setState] = useState(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [compactInfo, setCompactInfo] = useState("");
  const [versions, setVersions] = useState([]);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [noteList, setNoteList] = useState({ active: [], archived: [] });
  const [editingNote, setEditingNote] = useState(null);
  const [editText, setEditText] = useState("");
  const [tab, setTab] = useState("notes");
  const [noteFilter, setNoteFilter] = useState("active");
  const [search, setSearch] = useState("");
  const [copiedContext, setCopiedContext] = useState(false);
  const endpoint = `/api/agent-tools/agents/${encodeURIComponent(session.agentId || session.id)}/memory`;
  const canEdit = session.canEdit !== false;

  useEffect(() => {
    let active = true;
    api(`${endpoint}/history`).then((data) => { if (active) setVersions(data.versions || []); }).catch(() => {});
    api(`${endpoint}/notes`).then((data) => { if (active) setNoteList(data); }).catch(() => {});
    api(endpoint).then((data) => {
      if (active) { setState(data); setNotes(data.notes); }
    }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [endpoint, api]);

  async function refreshMeta() {
    const [historyData, notesData] = await Promise.all([
      api(`${endpoint}/history`).catch(() => ({ versions: [] })),
      api(`${endpoint}/notes`).catch(() => ({ active: [], archived: [] })),
    ]);
    setVersions(historyData.versions || []);
    setNoteList(notesData);
  }

  async function save(event) {
    event?.preventDefault();
    if (!state) return;
    setBusy(true); setError(""); setSaved(false);
    try {
      const next = await api(endpoint, { method: "PUT", body: JSON.stringify({ text: notes, revision: state.revision }) });
      setState(next); setNotes(next.notes); setSaved(true);
      await refreshMeta();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function changeNote(item, action) {
    if (!state) return;
    setBusy(true); setError(""); setSaved(false);
    try {
      const next = await api(`${endpoint}/notes/${encodeURIComponent(item.id)}`, { method: "POST", body: JSON.stringify({ action, text: action === "edit" ? editText : "", revision: state.revision }) });
      setState(next); setNotes(next.notes); setEditingNote(null); setSaved(true);
      await refreshMeta();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function compact() {
    setBusy(true); setError(""); setSaved(false); setCompactInfo("");
    try {
      const result = await api(`${endpoint}/compact`, { method: "POST", body: "{}" });
      const next = await api(endpoint);
      setState(next); setNotes(next.notes);
      await refreshMeta();
      setCompactInfo(result.compacted ? tr("Mémoire compactée : {0} → {1} caractères. L’ancienne version reste dans l’historique.", result.before.toLocaleString(LOCALE), result.after.toLocaleString(LOCALE)) : tr(result.reason || "Rien à compacter."));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function showVersion(id) {
    setBusy(true); setError("");
    try { setSelectedVersion(await api(`${endpoint}/history/${encodeURIComponent(id)}`)); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function restoreVersion() {
    if (!selectedVersion || !state) return;
    setBusy(true); setError(""); setSaved(false);
    try {
      const next = await api(`${endpoint}/history/${encodeURIComponent(selectedVersion.id)}/restore`, { method: "POST", body: JSON.stringify({ revision: state.revision }) });
      setState(next); setNotes(next.notes); setSaved(true); setSelectedVersion(null);
      await refreshMeta();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function deleteVersion() {
    if (!selectedVersion) return;
    setBusy(true); setError("");
    try {
      await api(`${endpoint}/history/${encodeURIComponent(selectedVersion.id)}`, { method: "DELETE" });
      setSelectedVersion(null);
      await refreshMeta();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const activeNotes = noteList.active || [];
  const archivedNotes = noteList.archived || [];
  const visibleNotes = useMemo(() => {
    const source = noteFilter === "archived" ? archivedNotes : activeNotes;
    const query = search.trim().toLocaleLowerCase(LOCALE);
    if (!query) return source;
    return source.filter((item) => String(item.text || "").toLocaleLowerCase(LOCALE).includes(query) || String(item.id || "").toLocaleLowerCase(LOCALE).includes(query));
  }, [activeNotes, archivedNotes, noteFilter, search]);

  const charCount = notes.length;
  const meterRatio = Math.min(100, Math.round((charCount / MEMORY_LIMIT) * 100));
  const meterTone = charCount >= MEMORY_LIMIT ? "full" : charCount >= MEMORY_LIMIT * 0.9 ? "near" : "";
  const dirty = Boolean(state && notes !== state.notes);

  return (
    <Modal onClose={onClose} size="lg" phone="full" className="ny-mem-modal" dismissible={!busy} noBody
      title={tr("Mémoire commune")} titleId="agent-memory-title" description={`${session.name} ${tr("· Codex / Claude / Antigravity")}`}
      headExtra={state && <div className={`ny-mem-meter-pill ${meterTone}`} title={tr("{0} / 32 000 caractères", charCount.toLocaleString(LOCALE))}>
        <span className="ny-mem-meter-bar" aria-hidden="true"><i style={{ width: `${meterRatio}%` }} /></span>
        <span>{charCount.toLocaleString(LOCALE)} / 32 000</span>
      </div>}
      footStart={<p className={`ny-mem-status${error ? " error" : ""}`} role={error ? "alert" : "status"}>
        {error || compactInfo || (saved ? tr("Mémoire enregistrée.") : dirty ? tr("Modifications non enregistrées dans l’éditeur.") : "")}
      </p>}
      actions={[
        { key: "close", label: tr("Fermer"), onClick: onClose, disabled: busy },
        canEdit && tab === "editor" && { key: "save", variant: "primary", label: busy ? tr("Enregistrement…") : tr("Enregistrer"), onClick: save, disabled: busy || !dirty, busy },
      ]}>
      <nav className="ny-mem-tabs" role="tablist" aria-label={tr("Sections de la mémoire")}>
        <button type="button" role="tab" aria-selected={tab === "notes"} className="ny-mem-tab" onClick={() => setTab("notes")}>
          <span>{tr("Notes")}</span><span className="ny-mem-tab-badge">{activeNotes.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "editor"} className="ny-mem-tab" onClick={() => setTab("editor")}>
          <span>{tr("Éditeur brut")}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "history"} className="ny-mem-tab" onClick={() => setTab("history")}>
          <span>{tr("Sauvegardes")}</span><span className="ny-mem-tab-badge">{versions.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "context"} className="ny-mem-tab" onClick={() => setTab("context")}>
          <span>{tr("Contexte complet")}</span>
        </button>
      </nav>

      <div className="ny-modal-body ny-mem-body">
        {!state && !error && <NoyauLoading size={36} label={tr("Chargement…")} />}

        {state && tab === "notes" && <>
          <div className="ny-mem-toolbar">
            <div className="ny-mem-search">
              <AppIcon name="search" size={14} />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("Rechercher dans les notes…")} aria-label={tr("Rechercher dans les notes…")} />
            </div>
            <div className="ny-mem-filter" role="group" aria-label={tr("Filtrer les notes")}>
              <button type="button" className={noteFilter === "active" ? "active" : ""} onClick={() => setNoteFilter("active")}>{tr("Actives")} ({activeNotes.length})</button>
              <button type="button" className={noteFilter === "archived" ? "active" : ""} onClick={() => setNoteFilter("archived")}>{tr("Archivées")} ({archivedNotes.length})</button>
            </div>
          </div>
          {dirty && <p role="status" className="memory-capacity-notice">{tr("Enregistre ou annule les modifications du bloc avant de modifier une note.")}</p>}
          <div className="ny-mem-scroll">
            {visibleNotes.length === 0 && <div className="ny-mem-empty">{search.trim() ? tr("Aucune note ne correspond à cette recherche.") : noteFilter === "archived" ? tr("Aucune note archivée.") : tr("Aucune note enregistrée pour cet agent.")}</div>}
            {visibleNotes.map((item) => {
              const timestamp = noteFilter === "archived" ? item.archivedAt : item.createdAt;
              return <article className="ny-mem-note" key={item.id}>
                <div className="ny-mem-note-head">
                  <span className="ny-mem-note-meta">{timestamp ? new Date(timestamp).toLocaleString(LOCALE) : tr("Date inconnue")} · {item.text.length.toLocaleString(LOCALE)} {tr("caractères")}</span>
                  {canEdit && <div className="ny-mem-note-actions">
                    {editingNote === item.id ? <>
                      <button type="button" className="ny-btn ny-btn--primary" disabled={busy || !editText.trim()} onClick={() => changeNote(item, "edit")}>{tr("Enregistrer")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy} onClick={() => setEditingNote(null)}>{tr("Annuler")}</button>
                    </> : noteFilter === "active" ? <>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => { setEditingNote(item.id); setEditText(item.text); }}>{tr("Modifier")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "archive")}>{tr("Archiver")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "delete")}>{tr("Supprimer")}</button>
                    </> : <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "unarchive")}>{tr("Réactiver")}</button>}
                  </div>}
                </div>
                {editingNote === item.id
                  ? <textarea value={editText} rows={4} onChange={(event) => setEditText(event.target.value)} maxLength={MEMORY_LIMIT} aria-label={tr("Modifier la note")} />
                  : <pre>{item.text}</pre>}
              </article>;
            })}
          </div>
        </>}

        {state && tab === "editor" && <form className="ny-mem-editor-form" onSubmit={save}>
          <label htmlFor="agent-memory-notes">{tr("Décisions, contraintes et prochaines étapes — sans secrets")}</label>
          <textarea id="agent-memory-notes" maxLength={MEMORY_LIMIT} value={notes} onChange={(event) => { setNotes(event.target.value); setSaved(false); }} readOnly={!canEdit} disabled={busy} />
          {charCount >= 28800 && <p role="status" className="memory-capacity-notice">{charCount >= MEMORY_LIMIT ? tr("Notes durables pleines : Noyau les compacte automatiquement, ou clique sur Compacter.") : tr("Notes durables bientôt pleines : Noyau les compacte automatiquement à 85 %.")}</p>}
          <div className="ny-mem-editor-bar">
            <small className="muted">{charCount.toLocaleString(LOCALE)}{" "}{tr("/ 32 000 caractères · passations et points automatiques conservés séparément")}</small>
            {canEdit && <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty || charCount < 400} onClick={compact} title={tr("Réécrit les notes en version courte via llm-proxy ; l’original reste dans l’historique")}>{busy ? tr("Compactage…") : tr("Compacter")}</button>}
          </div>
        </form>}

        {state && tab === "history" && <div className="ny-mem-history">
          <div className="ny-mem-history-list">
            {!versions.length && <div className="ny-mem-empty">{tr("Aucune sauvegarde disponible.")}</div>}
            {versions.map((version) => <button type="button" className="ny-mem-history-item" key={version.id} aria-current={selectedVersion?.id === version.id ? "true" : undefined} disabled={busy} onClick={() => showVersion(version.id)}>
              <strong>{new Date(version.at).toLocaleString(LOCALE)}</strong>
              <small>{version.size.toLocaleString(LOCALE)} {tr("caractères")} · {version.assistant || tr("Moteur inconnu")} · {version.reason}</small>
            </button>)}
          </div>
          <div className="ny-mem-history-detail">
            {!selectedVersion && <div className="ny-mem-empty">{tr("Sélectionne une sauvegarde pour la comparer aux notes actuelles.")}</div>}
            {selectedVersion && <>
              <div className="ny-mem-compare">
                <div className="ny-mem-compare-pane"><strong>{tr("Version sauvegardée")}</strong><pre>{selectedVersion.notes || "—"}</pre></div>
                <div className="ny-mem-compare-pane"><strong>{tr("Notes actuelles")}</strong><pre>{state.notes || "—"}</pre></div>
              </div>
              {canEdit && <div className="ny-mem-footer-actions"><button type="button" className="ny-btn ny-btn--ghost" disabled={busy} onClick={deleteVersion}>{tr("Supprimer")}</button><button type="button" className="ny-btn ny-btn--primary" disabled={busy || dirty} onClick={restoreVersion}>{tr("Restaurer cette version")}</button></div>}
            </>}
          </div>
        </div>}

        {state && tab === "context" && <div className="ny-mem-context-box">
          <div className="ny-mem-toolbar">
            <small className="muted">{tr("Notes conservées avec cet agent, relues au prochain démarrage ou changement de moteur ; aucun redémarrage imposé aux agents actifs.")}</small>
            <button type="button" className="ny-btn ny-btn--ghost" onClick={async () => { try { await navigator.clipboard?.writeText(state.text || ""); setCopiedContext(true); setTimeout(() => setCopiedContext(false), 2000); } catch { /* presse-papiers optionnel */ } }}>{copiedContext ? tr("Copié") : tr("Copier")}</button>
          </div>
          <pre className="ny-mem-context-pre">{state.text || "—"}</pre>
        </div>}
      </div>
    </Modal>
  );
}
