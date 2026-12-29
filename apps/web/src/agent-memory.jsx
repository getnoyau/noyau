// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { tr, LOCALE } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { Button } from "./ui/button.jsx";
import { Modal } from "./ui/modal.jsx";
import { AgentContextPreview } from "./conversation/agent-context-preview.jsx";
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
  const label = state === "full" ? tr("agent.memoryFull") : tr("agent.memoryNearlyFull");
  // Icon only in the header: the long label squashed the agent name; it stays as a tooltip and for screen readers.
  return <button type="button" className={`memory-warning ${state}`} onClick={onOpen} aria-label={`${label} · ${tr("agent.openSharedMemory")}`} title={`${label} · ${tr("agent.openSharedMemory")}`}>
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
  // The notes "Tidy up" would archive, shown first; then those it archived, until the window closes.
  const [tidyList, setTidyList] = useState(null);
  const [tidied, setTidied] = useState([]);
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

  async function previewTidy() {
    setBusy(true); setError(""); setSaved(false); setCompactInfo("");
    try {
      const { revision, notes: found } = await api(`${endpoint}/tidy`);
      if (revision !== state.revision) {
        const next = await api(endpoint);
        setState(next); setNotes(next.notes);
        await refreshMeta();
      }
      if (found.length) setTidyList({ revision, notes: found });
      else setCompactInfo(tr("agent.tidyNothing"));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function applyTidy({ ids, revision, isUndo = false }) {
    setBusy(true); setError(""); setSaved(false); setCompactInfo("");
    try {
      const next = await api(`${endpoint}/tidy`, { method: "POST", body: JSON.stringify({ ids, revision, isUndo }) });
      setState(next); setNotes(next.notes); setTidied(isUndo ? [] : ids);
      if (isUndo) setCompactInfo(tr("agent.tidyUndone"));
      await refreshMeta();
    } catch (err) { setError(err.message); }
    finally { setTidyList(null); setBusy(false); }
  }

  async function compact() {
    setBusy(true); setError(""); setSaved(false); setCompactInfo("");
    try {
      const result = await api(`${endpoint}/compact`, { method: "POST", body: "{}" });
      const next = await api(endpoint);
      setState(next); setNotes(next.notes);
      await refreshMeta();
      setCompactInfo(result.compacted ? tr("agent.memoryCompactedCharactersPreviousVersion", result.before.toLocaleString(LOCALE), result.after.toLocaleString(LOCALE)) : tr(result.reason || "Nothing to compact."));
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
      title={tr("agent.sharedMemory")} titleId="agent-memory-title" description={`${session.name} ${tr("agent.codexClaudeAntigravity")}`}
      headExtra={state && <div className={`ny-mem-meter-pill ${meterTone}`} title={tr("agent.32000Characters", charCount.toLocaleString(LOCALE))}>
        <span className="ny-mem-meter-bar" aria-hidden="true"><i style={{ width: `${meterRatio}%` }} /></span>
        <span>{charCount.toLocaleString(LOCALE)} / 32 000</span>
      </div>}
      footStart={<p className={`ny-mem-status${error ? " error" : ""}`} role={error ? "alert" : "status"}>
        {error || compactInfo || (saved ? tr("agent.memorySaved") : dirty ? tr("agent.unsavedChangesEditor") : "")}
      </p>}
      actions={[
        { key: "close", label: tr("common.close"), onClick: onClose, disabled: busy },
        canEdit && tab === "editor" && { key: "save", variant: "primary", label: busy ? tr("common.saving") : tr("common.save"), onClick: save, disabled: busy || !dirty, busy },
      ]}>
      <nav className="ny-mem-tabs" role="tablist" aria-label={tr("agent.memorySections")}>
        <button type="button" role="tab" aria-selected={tab === "notes"} className="ny-mem-tab" onClick={() => setTab("notes")}>
          <span>{tr("common.notes")}</span><span className="ny-mem-tab-badge">{activeNotes.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "editor"} className="ny-mem-tab" onClick={() => setTab("editor")}>
          <span>{tr("agent.rawEditor")}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "history"} className="ny-mem-tab" onClick={() => setTab("history")}>
          <span>{tr("common.backups")}</span><span className="ny-mem-tab-badge">{versions.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "context"} className="ny-mem-tab" onClick={() => setTab("context")}>
          <span>{tr("memoryPreview.tab")}</span>
        </button>
      </nav>

      <div className="ny-modal-body ny-mem-body">
        {!state && !error && <NoyauLoading size={36} label={tr("common.loading")} />}

        {state && tab === "notes" && tidyList && <section className="ny-mem-tidy" aria-label={tr("agent.tidyUp")}>
          <p className="ny-mem-tidy-intro">{tr("agent.tidyIntro", tidyList.notes.length)}</p>
          <div className="ny-mem-scroll">
            {tidyList.notes.map((item) => <article className="ny-mem-note" key={item.id}>
              <span className="ny-mem-note-meta">{item.createdAt ? new Date(item.createdAt).toLocaleString(LOCALE) : tr("agent.unknownDate")}</span>
              <pre>{item.text}</pre>
            </article>)}
          </div>
          <div className="ny-mem-footer-actions">
            <Button variant="ghost" disabled={busy} onClick={() => setTidyList(null)}>{tr("common.cancel")}</Button>
            <Button variant="primary" disabled={busy} onClick={() => applyTidy({ ids: tidyList.notes.map((item) => item.id), revision: tidyList.revision })}>{tr("agent.tidyArchive", tidyList.notes.length)}</Button>
          </div>
        </section>}

        {state && tab === "notes" && !tidyList && <>
          <div className="ny-mem-toolbar">
            <div className="ny-mem-search">
              <AppIcon name="search" size={14} />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("agent.searchNotes")} aria-label={tr("agent.searchNotes")} />
            </div>
            <div className="ny-mem-filter" role="group" aria-label={tr("agent.filterNotes")}>
              <button type="button" className={noteFilter === "active" ? "active" : ""} onClick={() => setNoteFilter("active")}>{tr("agent.activeFemininePlural")} ({activeNotes.length})</button>
              <button type="button" className={noteFilter === "archived" ? "active" : ""} onClick={() => setNoteFilter("archived")}>{tr("agent.archivedFemininePlural")} ({archivedNotes.length})</button>
            </div>
            {canEdit && activeNotes.length > 0 && <Button className="ny-mem-tidy-open" disabled={busy || dirty} onClick={previewTidy}>{tr("agent.tidyUp")}</Button>}
          </div>
          {dirty && <p role="status" className="memory-capacity-notice">{tr("agent.saveDiscardChangesFullText")}</p>}
          {tidied.length > 0 && <div className="ny-mem-tidied" role="status">
            <span>{tr("agent.tidyDone", tidied.length)}</span>
            <Button variant="ghost" disabled={busy || dirty} onClick={() => applyTidy({ ids: tidied, revision: state.revision, isUndo: true })}>{tr("agent.tidyUndo")}</Button>
          </div>}
          <div className="ny-mem-scroll">
            {visibleNotes.length === 0 && <div className="ny-mem-empty">{search.trim() ? tr("agent.noNoteMatchesSearch") : noteFilter === "archived" ? tr("agent.noArchivedNotes") : tr("agent.noNotesSavedAgent")}</div>}
            {visibleNotes.map((item) => {
              const timestamp = noteFilter === "archived" ? item.archivedAt : item.createdAt;
              return <article className="ny-mem-note" key={item.id}>
                <div className="ny-mem-note-head">
                  <span className="ny-mem-note-meta">{timestamp ? new Date(timestamp).toLocaleString(LOCALE) : tr("agent.unknownDate")} · {item.text.length.toLocaleString(LOCALE)} {tr("agent.characters")}{item.isKept && noteFilter === "active" ? ` · ${tr("agent.notePinned")}` : ""}</span>
                  {canEdit && <div className="ny-mem-note-actions">
                    {editingNote === item.id ? <>
                      <button type="button" className="ny-btn ny-btn--primary" disabled={busy || !editText.trim()} onClick={() => changeNote(item, "edit")}>{tr("common.save")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy} onClick={() => setEditingNote(null)}>{tr("common.cancel")}</button>
                    </> : noteFilter === "active" ? <>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => { setEditingNote(item.id); setEditText(item.text); }}>{tr("common.edit")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" title={tr("agent.pinNoteHelp")} disabled={busy || dirty} onClick={() => changeNote(item, item.isKept ? "unpin" : "pin")}>{item.isKept ? tr("common.unpin") : tr("common.pin")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "archive")}>{tr("common.archive")}</button>
                      <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "delete")}>{tr("common.delete")}</button>
                    </> : <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty} onClick={() => changeNote(item, "unarchive")}>{tr("agent.reactivate")}</button>}
                  </div>}
                </div>
                {editingNote === item.id
                  ? <textarea value={editText} rows={4} onChange={(event) => setEditText(event.target.value)} maxLength={MEMORY_LIMIT} aria-label={tr("agent.editNote")} />
                  : <pre>{item.text}</pre>}
              </article>;
            })}
          </div>
        </>}

        {state && tab === "editor" && <form className="ny-mem-editor-form" onSubmit={save}>
          <label htmlFor="agent-memory-notes">{tr("agent.decisionsConstraintsNextStepsNo")}</label>
          <textarea id="agent-memory-notes" maxLength={MEMORY_LIMIT} value={notes} onChange={(event) => { setNotes(event.target.value); setSaved(false); }} readOnly={!canEdit} disabled={busy} />
          {charCount >= 28800 && <p role="status" className="memory-capacity-notice">{charCount >= MEMORY_LIMIT ? tr("agent.durableNotesFullNoyauCompacts") : tr("agent.durableNotesAlmostFullNoyau")}</p>}
          <div className="ny-mem-editor-bar">
            <small className="muted">{charCount.toLocaleString(LOCALE)}{" "}{tr("agent.32000CharactersHandoversAutomatic")}</small>
            {canEdit && <button type="button" className="ny-btn ny-btn--ghost" disabled={busy || dirty || charCount < 400} onClick={compact} title={tr("agent.rewritesNotesShorterThroughLlm")}>{busy ? tr("agent.compacting") : tr("agent.compactVerb")}</button>}
          </div>
        </form>}

        {state && tab === "history" && <div className="ny-mem-history">
          <div className="ny-mem-history-list">
            {!versions.length && <div className="ny-mem-empty">{tr("agent.noBackupsAvailable")}</div>}
            {versions.map((version) => <button type="button" className="ny-mem-history-item" key={version.id} aria-current={selectedVersion?.id === version.id ? "true" : undefined} disabled={busy} onClick={() => showVersion(version.id)}>
              <strong>{new Date(version.at).toLocaleString(LOCALE)}</strong>
              <small>{version.size.toLocaleString(LOCALE)} {tr("agent.characters")} · {version.assistant || tr("agent.unknownEngine")} · {version.reason}</small>
            </button>)}
          </div>
          <div className="ny-mem-history-detail">
            {!selectedVersion && <div className="ny-mem-empty">{tr("agent.selectBackupCompareCurrentNotes")}</div>}
            {selectedVersion && <>
              <div className="ny-mem-compare">
                <div className="ny-mem-compare-pane"><strong>{tr("agent.savedVersion")}</strong><pre>{selectedVersion.notes || "—"}</pre></div>
                <div className="ny-mem-compare-pane"><strong>{tr("agent.currentNotes")}</strong><pre>{state.notes || "—"}</pre></div>
              </div>
              {canEdit && <div className="ny-mem-footer-actions"><button type="button" className="ny-btn ny-btn--ghost" disabled={busy} onClick={deleteVersion}>{tr("common.delete")}</button><button type="button" className="ny-btn ny-btn--primary" disabled={busy || dirty} onClick={restoreVersion}>{tr("agent.restoreVersion")}</button></div>}
            </>}
          </div>
        </div>}

        {state && tab === "context" && <div className="ny-mem-scroll"><AgentContextPreview session={session} api={api} /></div>}
      </div>
    </Modal>
  );
}
