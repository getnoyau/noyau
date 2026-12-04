// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, trKey } from "./i18n.js";
import { relativeDate } from "./relative-date.js";
import { forgetVaultHandle, localVaultSupported, pickVault, saveVaultHandle, syncLocalVault, vaultPermission, loadVaultHandle } from "./obsidian-local.js";
import { Modal } from "./ui/modal.jsx";
import "./notes-import.css";

const SOURCES = [
  { id: "markdown", icon: "file", label: "Markdown", hint: ".md files with their images, or a .zip archive containing them." },
  { id: "obsidian", icon: "folder", label: "Obsidian", hint: "Sync a vault both ways, or import it once: folders, tags, links and attachments are kept." },
  { id: "notion", icon: "archive", label: "Notion", hint: "Notion's “Markdown & CSV” export, as a .zip." },
  { id: "enex", icon: "note", label: "Evernote", hint: "One or more .enex files exported from Evernote." },
  { id: "onenote", icon: "refresh", label: "OneNote", hint: "Sync with a OneNote section through Microsoft." },
  { id: "export", icon: "download", label: "Export", hint: "All your notes as Markdown, with their images, ready for Obsidian." },
];
const ACCEPT = { markdown: ".md,.markdown,.txt,.zip,image/*,.pdf", notion: ".zip,.md", enex: ".enex,.zip" };

function count(result, vault) {
  const parts = [[result.created, trKey("notes.created"), trKey("notes.createdPlural")], [result.updated, trKey("notes.updatedFeminine"), trKey("notes.updatedFemininePlural")], [result.unchanged, trKey("notes.unchanged"), trKey("notes.unchangedPlural")], vault ? [result.pushed, trKey("notes.writtenVault"), trKey("notes.writtenVaultPlural")] : [result.pushed, trKey("notes.sentOnenote"), trKey("notes.sentOnenotePlural")], [result.trashed, trKey("notes.movedTrash"), trKey("notes.movedTrashPlural")], [result.attachments, trKey("notes.imageAttachment"), trKey("notes.imagesAttachments")]];
  return parts.filter(([value]) => value).map(([value, one, many]) => trCount(value, one, many)).join(" · ") || tr("notes.nothingDoEverythingUpDate");
}

function Report({ result, vault = false }) {
  if (!result) return null;
  const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
  return <div className="nyi-report" role="status">
    <p><AppIcon name="check" size={14}/>{count(result, vault)}</p>
    {conflicts.length > 0 && <details open><summary><AppIcon name="alert" size={13}/>{vault ? trCount(conflicts.length, "notes.conflictChangedBothSidesNoyau", "notes.conflictsChangedBothSidesNoyau") : trCount(conflicts.length, "notes.conflictNoteEditedNoyauSince", "notes.conflictsNotesEditedNoyauSince")}</summary><ul>{conflicts.slice(0, 20).map((entry, index) => <li key={index}>{(vault ? entry.path : entry.title) || entry.title || entry.path || tr("common.untitled")}</li>)}</ul></details>}
    {result.errors?.length > 0 && <details><summary><AppIcon name="alert" size={13}/>{trCount(result.errors.length, "notes.itemSkipped", "notes.itemsSkipped")}</summary><ul>{result.errors.slice(0, 20).map((entry, index) => <li key={index}><b>{entry.title || entry.path}</b> {entry.error}</li>)}</ul></details>}
  </div>;
}

function NotebookSelect({ notebooks, value, onChange, label = tr("notes.destinationNotebook") }) {
  return <label className="nyi-field"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}>
    {notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.personal ? tr("notes.myNotes") : notebook.name}</option>)}
  </select></label>;
}

function FileImport({ api, source, notebooks, notebookId, onNotebook, onImported }) {
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const folder = source.id === "obsidian";
  useEffect(() => { setFiles([]); setResult(null); setError(""); }, [source.id]);
  useEffect(() => { if (folder && input.current) input.current.setAttribute("webkitdirectory", ""); else input.current?.removeAttribute("webkitdirectory"); }, [folder]);
  const size = files.reduce((total, file) => total + file.size, 0);
  async function run() {
    setBusy(true); setError(""); setResult(null);
    try {
      const form = new FormData();
      form.append("format", source.id);
      form.append("notebookId", notebookId);
      for (const file of files) form.append("files", file, file.webkitRelativePath || file.name);
      const value = await api("/api/notes-sync/import", { method: "POST", body: form });
      setResult(value);
      setFiles([]);
      onImported();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <div className="nyi-pane">
    <button type="button" className={`nyi-drop ${over ? "nyi-drop-over" : ""}`} onClick={() => input.current?.click()}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); setFiles([...event.dataTransfer.files]); setResult(null); }}>
      <AppIcon name={source.icon} size={22}/>
      {files.length ? <><b>{trCount(files.length, "notes.fileReady", "notes.filesReady")}</b><small>{(size / 1024 / 1024).toFixed(size > 1024 * 1024 ? 1 : 2)} Mo · {tr("notes.clickChange")}</small></>
        : <><b>{folder ? tr("notes.chooseVaultFolder") : tr("notes.dropFilesHere")}</b><small>{folder ? tr("notes.dropMdFilesHere") : tr("notes.clickBrowse")}</small></>}
    </button>
    <input ref={input} type="file" hidden multiple accept={folder ? undefined : ACCEPT[source.id]} aria-label={tr("notes.filesImport")} onChange={(event) => { setFiles([...event.target.files]); setResult(null); event.target.value = ""; }}/>
    <NotebookSelect notebooks={notebooks} value={notebookId} onChange={onNotebook}/>
    <p className="nyi-hint">{tr("notes.reImportingSameSourceUpdates")}</p>
    {error && <p className="nyn-error" role="alert">{error}</p>}
    <Report result={result}/>
    <footer><button type="button" className="ny-btn ny-btn--primary" disabled={!files.length || busy} onClick={run}>{busy ? tr("notes.importingLong") : tr("notes.import")}</button></footer>
  </div>;
}

function Toggle({ checked, onChange, label, hint }) {
  return <label className="nyi-toggle"><input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)}/><i aria-hidden="true"/><span><b>{label}</b>{hint && <small>{hint}</small>}</span></label>;
}

function OneNote({ api, notebooks, defaultNotebook, onImported, flash }) {
  const [status, setStatus] = useState(null);
  const [clientId, setClientId] = useState("");
  const [tenant, setTenant] = useState("common");
  const [editing, setEditing] = useState(false);
  const [tree, setTree] = useState(null);
  const [section, setSection] = useState("");
  const [target, setTarget] = useState(defaultNotebook);
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(flash?.error || "");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    try {
      // Réponse partielle (mode démo, serveur plus ancien) : pas de liste de sections plutôt qu'un écran planté.
      const value = await api("/api/notes-sync/onenote");
      setStatus({ ...value, links: Array.isArray(value?.links) ? value.links : [] });
      setClientId(value.clientId || "");
      setTenant(value.tenant || "common");
    } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!status?.connected || tree) return;
    api("/api/notes-sync/onenote/notebooks").then((value) => setTree(value.notebooks)).catch((failure) => setError(failure.message));
  }, [api, status?.connected, tree]);
  const act = async (key, work) => {
    setBusy(key); setError("");
    try { await work(); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  };
  if (!status) return <div className="nyi-pane nyi-loading">{error ? <p className="nyn-error" role="alert">{error}</p> : <p className="nyn-muted">{tr("common.loading")}</p>}</div>;
  const linked = new Set(status.links.map((link) => link.sectionId));
  const nameOf = (id) => { const notebook = notebooks.find((item) => item.id === id); return notebook ? (notebook.personal ? tr("notes.myNotes") : notebook.name) : tr("notes.deletedNotebook"); };
  const setup = !status.configured || editing;

  return <div className="nyi-pane">
    {setup ? <section className="nyi-card">
      <h4>{tr("notes.1MicrosoftApplication")}</h4>
      <p className="nyi-hint">{tr("notes.registerApplicationAzurePortalMicrosoft")}</p>
      <label className="nyi-field"><span>{tr("notes.redirectUriRegister")}</span><span className="nyi-copy"><code>{status.redirectUri}</code><button type="button" className="nyn-icon" aria-label={tr("notes.copyRedirectUri")} onClick={async () => { try { await navigator.clipboard.writeText(status.redirectUri); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* presse-papiers refusé */ } }}><AppIcon name={copied ? "check" : "copy"} size={13}/></button></span></label>
      <div className="nyi-row">
        <label className="nyi-field nyi-grow"><span>{tr("notes.applicationClientId")}</span><input value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} autoComplete="off"/></label>
        <label className="nyi-field"><span>{tr("notes.tenant")}</span><input value={tenant} onChange={(event) => setTenant(event.target.value)} placeholder="common" spellCheck={false} autoComplete="off"/></label>
      </div>
      <footer>
        {editing && <button type="button" className="ny-btn" onClick={() => { setEditing(false); setClientId(status.clientId); setTenant(status.tenant); }}>{tr("common.cancel")}</button>}
        <button type="button" className="ny-btn ny-btn--primary" disabled={!clientId.trim() || Boolean(busy)} onClick={() => act("config", async () => { setStatus({ ...(await api("/api/notes-sync/onenote/config", { method: "PUT", body: JSON.stringify({ clientId, tenant }) })) }); setEditing(false); })}>{tr("common.save")}</button>
      </footer>
    </section> : !status.connected ? <section className="nyi-card nyi-connect">
      <div><h4>{tr("notes.2SignMicrosoft")}</h4><p className="nyi-hint">{status.lastError || tr("notes.noyauOpensMicrosoftSignPage")}</p></div>
      <footer>
        <button type="button" className="ny-btn" onClick={() => setEditing(true)}>{tr("notes.changeApplication")}</button>
        <button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy)} onClick={() => act("connect", async () => { const { url } = await api("/api/notes-sync/onenote/connect", { method: "POST", body: "{}" }); window.location.assign(url); })}><AppIcon name="external" size={13}/>{tr("notes.signMicrosoft")}</button>
      </footer>
    </section> : <>
      <section className="nyi-account">
        <span className="nyi-avatar" aria-hidden="true">{(status.account?.name || "M").slice(0, 1).toUpperCase()}</span>
        <span><b>{status.account?.name || tr("notes.microsoftAccount")}</b><small>{status.account?.email || ""}{status.connectedAt ? ` · ${tr("notes.connected", relativeDate(status.connectedAt))}` : ""}</small></span>
        <button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={() => act("disconnect", async () => { setStatus({ ...status, ...(await api("/api/notes-sync/onenote", { method: "DELETE" })) }); setTree(null); })}>{tr("common.disconnect")}</button>
      </section>
      {status.links.length > 0 && <ul className="nyi-links" aria-label={tr("notes.linkedSections")}>
        {status.links.map((link) => <li key={link.id}>
          <div className="nyi-link-head">
            <span><b>{link.notebookName ? `${link.notebookName} › ` : ""}{link.sectionName}</b><small>{tr("notes.into", nameOf(link.noyauNotebookId))} · {link.lastSync ? tr("notes.syncedFeminine", relativeDate(link.lastSync)) : tr("notes.neverSyncedFeminine")}{link.pageCount ? ` · ${trCount(link.pageCount, "notes.page", "notes.pages")}` : ""}</small></span>
            <button type="button" className="nyn-icon" aria-label={tr("notes.sync", link.sectionName)} title={tr("notes.syncNow")} disabled={busy === link.id} onClick={() => act(link.id, async () => { const value = await api(`/api/notes-sync/onenote/links/${link.id}/sync`, { method: "POST", body: "{}" }); setResult(value); onImported(); await load(); })}><span className={busy === link.id ? "nyi-spin" : undefined}><AppIcon name="refresh" size={14}/></span></button>
            <button type="button" className="nyn-icon" aria-label={tr("notes.unlink", link.sectionName)} title={tr("notes.unlinkNotesStayNoyau")} onClick={() => act(`rm-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "DELETE" })) }))}><AppIcon name="trash" size={13}/></button>
          </div>
          <div className="nyi-link-opts">
            <Toggle checked={link.auto} label={tr("common.automatic")} hint={tr("notes.everyHour")} onChange={(auto) => act(`auto-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ auto }) })) }))}/>
            <Toggle checked={link.push} label={tr("notes.sendOnenote")} hint={tr("notes.notebooksNoyauNotes")} onChange={(value) => act(`push-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ push: value }) })) }))}/>
          </div>
          {link.lastError && <p className="nyn-error">{link.lastError}</p>}
          {link.lastResult?.conflicts > 0 && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{trCount(link.lastResult.conflicts, "notes.conflictLastTimeNoyauVersion", "notes.conflictsLastTimeNoyauVersion")}</p>}
        </li>)}
      </ul>}
      <section className="nyi-card">
        <h4>{status.links.length ? tr("notes.linkAnotherSection") : tr("notes.linkSection")}</h4>
        {!tree ? <p className="nyn-muted">{tr("notes.readingOnenoteNotebooks")}</p> : <>
          <div className="nyi-row">
            <label className="nyi-field nyi-grow"><span>{tr("notes.onenoteSection")}</span><select value={section} onChange={(event) => setSection(event.target.value)}>
              <option value="">{tr("notes.choose")}</option>
              {tree.map((notebook) => <optgroup key={notebook.id} label={notebook.name}>{notebook.sections.map((item) => <option key={item.id} value={item.id} disabled={linked.has(item.id)}>{item.name}{linked.has(item.id) ? ` · ${tr("notes.linkedFeminineRelinked")}` : ""}</option>)}</optgroup>)}
            </select></label>
            <NotebookSelect notebooks={notebooks} value={target} onChange={setTarget} label={tr("notes.noyauNotebook")}/>
          </div>
          <Toggle checked={push} onChange={setPush} label={tr("notes.alsoSendNoyauNotesOnenote")} hint={tr("notes.otherwiseOnenoteStaysSourceNoyau")}/>
          <footer><button type="button" className="ny-btn ny-btn--primary" disabled={!section || Boolean(busy)} onClick={() => act("link", async () => {
            const { link } = await api("/api/notes-sync/onenote/links", { method: "POST", body: JSON.stringify({ sectionId: section, notebookId: target, push }) });
            setSection(""); setPush(false);
            await load();
            setBusy(link.id);
            const value = await api(`/api/notes-sync/onenote/links/${link.id}/sync`, { method: "POST", body: "{}" });
            setResult(value); onImported(); await load();
          })}>{busy === "link" ? tr("common.linking") : tr("notes.linkSync")}</button></footer>
        </>}
      </section>
    </>}
    {error && <p className="nyn-error" role="alert">{error}</p>}
    <Report result={result}/>
    <p className="nyi-hint">{tr("notes.pagesChangedOnenoteImportedAgain")}</p>
  </div>;
}

function VaultSync({ api, notebooks, defaultNotebook, onImported }) {
  const [status, setStatus] = useState(null);
  const [handles, setHandles] = useState({});
  const [target, setTarget] = useState(defaultNotebook);
  const [serverPath, setServerPath] = useState("");
  const [roots, setRoots] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState("");
  const supported = localVaultSupported();
  const load = useCallback(async () => {
    try {
      const value = await api("/api/notes-sync/obsidian");
      const links = Array.isArray(value?.links) ? value.links : [];
      setStatus({ ...value, links });
      setRoots((value.roots || []).join("\n"));
      const found = {};
      for (const link of links) if (link.mode === "browser") found[link.id] = Boolean(await loadVaultHandle(link.id));
      setHandles(found);
    } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!target && defaultNotebook) setTarget(defaultNotebook); }, [target, defaultNotebook]);
  // Carnet déjà relié : on propose d'office le premier carnet libre.
  useEffect(() => {
    if (!status) return;
    const taken = new Set(status.links.map((link) => link.notebookId));
    if (target && !taken.has(target)) return;
    const free = notebooks.find((notebook) => !taken.has(notebook.id));
    if (free) setTarget(free.id);
  }, [status, notebooks, target]);
  const act = async (key, work) => {
    setBusy(key); setError(""); setResult(null);
    try { await work(); } catch (failure) { setError(failure.message); } finally { setBusy(""); setProgress(""); }
  };
  const onProgress = (step) => setProgress(step.step === "list" ? tr("notes.readingVault") : step.step === "upload" ? tr("notes.sendingFiles", step.done, step.total) : tr("notes.writingVault"));
  const runLocal = async (link, handle) => {
    let root = handle || await loadVaultHandle(link.id);
    if (!root) { root = await pickVault(); await saveVaultHandle(link.id, root); }
    if (await vaultPermission(root, true) !== "granted") throw new Error(tr("notes.folderAccessDeniedAllowReading"));
    const value = await syncLocalVault({ api, linkId: link.id, handle: root, onProgress });
    setProgress(""); setResult(value); onImported(); await load();
  };
  const sync = (link) => act(link.id, async () => {
    if (link.mode === "server") { setResult(await api(`/api/notes-sync/obsidian/links/${link.id}/sync`, { method: "POST", body: "{}" })); onImported(); await load(); return; }
    await runLocal(link);
  });
  const repick = (link) => act(link.id, async () => { const root = await pickVault(); await saveVaultHandle(link.id, root); await runLocal(link, root); });
  const linkLocal = () => act("local", async () => {
    let root;
    try { root = await pickVault(); } catch (failure) { if (failure?.name === "AbortError") return; throw failure; }
    const { link } = await api("/api/notes-sync/obsidian/links", { method: "POST", body: JSON.stringify({ mode: "browser", name: root.name, notebookId: target }) });
    await saveVaultHandle(link.id, root);
    await load();
    setBusy(link.id);
    await runLocal(link, root);
  });
  const linkServer = () => act("server", async () => {
    const { link } = await api("/api/notes-sync/obsidian/links", { method: "POST", body: JSON.stringify({ mode: "server", path: serverPath.trim(), notebookId: target }) });
    setServerPath("");
    await load();
    setBusy(link.id);
    setResult(await api(`/api/notes-sync/obsidian/links/${link.id}/sync`, { method: "POST", body: "{}" }));
    onImported(); await load();
  });
  if (!status) return <section className="nyi-card nyi-vaults">{error ? <p className="nyn-error" role="alert">{error}</p> : <p className="nyn-muted">{tr("common.loading")}</p>}</section>;
  const nameOf = (id) => { const notebook = notebooks.find((item) => item.id === id); return notebook ? (notebook.personal ? tr("notes.myNotes") : notebook.name) : tr("notes.deletedNotebook"); };
  const linked = new Set(status.links.map((link) => link.notebookId));
  return <section className="nyi-card nyi-vaults" aria-label={tr("notes.syncVault")}>
    <h4>{tr("notes.syncVault")}</h4>
    <p className="nyi-hint">{tr("notes.changesGoBothWaysNote")}</p>
    {status.links.length > 0 && <ul className="nyi-links" aria-label={tr("notes.linkedVaults")}>
      {status.links.map((link) => {
        const lost = link.mode === "browser" && supported && !handles[link.id];
        return <li key={link.id}>
          <div className="nyi-link-head">
            <span><b>{link.name}</b><small>{link.mode === "server" ? tr("notes.server") : tr("notes.computer")} · {tr("notes.into", nameOf(link.notebookId))} · {link.lastSync ? tr("notes.synced", relativeDate(link.lastSync)) : tr("notes.neverSynced")}{link.noteCount ? ` · ${trCount(link.noteCount, "notes.note", "notes.notes")}` : ""}</small></span>
            {(link.mode === "server" || supported) && <button type="button" className="nyn-icon" aria-label={tr("notes.sync", link.name)} title={tr("notes.syncNow")} disabled={Boolean(busy)} onClick={() => (lost ? repick(link) : sync(link))}><span className={busy === link.id ? "nyi-spin" : undefined}><AppIcon name="refresh" size={14}/></span></button>}
            <button type="button" className="nyn-icon" aria-label={tr("notes.unlink", link.name)} title={tr("notes.unlinkNotesVaultStayIntact")} disabled={Boolean(busy)} onClick={() => act(`rm-${link.id}`, async () => { setStatus({ ...status, ...(await api(`/api/notes-sync/obsidian/links/${link.id}`, { method: "DELETE" })) }); await forgetVaultHandle(link.id); })}><AppIcon name="trash" size={13}/></button>
          </div>
          {link.mode === "server" && link.path && <code className="nyi-path">{link.path}</code>}
          <div className="nyi-link-opts">
            <Toggle checked={link.auto} label={tr("common.automatic")} hint={link.mode === "server" ? tr("notes.soonFileChanges") : tr("notes.whenNotesOpens")} onChange={(auto) => act(`auto-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/obsidian/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ auto }) })) }))}/>
          </div>
          {lost && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{tr("notes.folderNotFoundBrowserSyncing")}</p>}
          {link.lastError && <p className="nyn-error">{link.lastError}</p>}
          {link.lastResult?.conflicts > 0 && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{trCount(link.lastResult.conflicts, "notes.conflictLastTimeNoyauVersion", "notes.conflictsLastTimeNoyauVersion")}</p>}
        </li>;
      })}
    </ul>}
    <NotebookSelect notebooks={notebooks} value={target} onChange={setTarget} label={tr("notes.noyauNotebook")}/>
    {linked.has(target) && <p className="nyi-hint">{tr("notes.notebookAlreadyLinkedVaultChoose")}</p>}
    {supported ? <footer><button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy) || !target || linked.has(target)} onClick={linkLocal}><AppIcon name="folder" size={13}/>{busy === "local" ? tr("common.linking") : tr("notes.chooseVaultComputer")}</button></footer>
      : <p className="nyi-warn" role="note"><AppIcon name="alert" size={12}/>{tr("notes.browserCannotLinkFolderSafari")}</p>}
    {status.admin && <details className="nyi-server">
      <summary><AppIcon name="chevron" size={13}/><span>{tr("notes.vaultServerAdministrator")}</span></summary>
      <div className="nyi-server-body">
      <p className="nyi-hint">{tr("notes.serverFolderKeptUpDate")}</p>
      <label className="nyi-field"><span>{tr("notes.allowedRootsOnePerLine")}</span><textarea rows={2} value={roots} onChange={(event) => setRoots(event.target.value)} placeholder="/srv/obsidian" spellCheck={false}/></label>
      <footer><button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={() => act("roots", async () => setStatus({ ...status, ...(await api("/api/notes-sync/obsidian/roots", { method: "PUT", body: JSON.stringify({ roots: roots.split("\n") }) })) }))}>{tr("notes.saveRoots")}</button></footer>
      <label className="nyi-field"><span>{tr("notes.vaultPathServer")}</span><input value={serverPath} onChange={(event) => setServerPath(event.target.value)} placeholder="/srv/obsidian/Mon coffre" spellCheck={false} autoComplete="off"/></label>
      <footer><button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy) || !serverPath.trim() || !target || linked.has(target) || !(status.roots || []).length} onClick={linkServer}>{busy === "server" ? tr("common.linking") : tr("notes.linkSync")}</button></footer>
      </div>
    </details>}
    {progress && <p className="nyn-muted" role="status">{progress}</p>}
    {error && <p className="nyn-error" role="alert">{error}</p>}
    <Report result={result} vault/>
  </section>;
}

function Export({ notebooks }) {
  const [scope, setScope] = useState("");
  const href = `/api/notes-sync/export${scope ? `?notebook=${encodeURIComponent(scope)}` : ""}`;
  return <div className="nyi-pane">
    <label className="nyi-field"><span>{tr("notes.whatShouldExported")}</span><select value={scope} onChange={(event) => setScope(event.target.value)}>
      <option value="">{tr("notes.allReadableNotes")}</option>
      {notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.personal ? tr("notes.myNotes") : notebook.name}</option>)}
    </select></label>
    <ul className="nyi-points">
      <li>{tr("notes.oneFolderPerNotebookThen")}</li>
      <li>{tr("notes.oneMdFilePerNote")}</li>
      <li>{tr("notes.opensObsidianVaultCanImported")}</li>
    </ul>
    <footer><a className="ny-btn ny-btn--primary" href={href} download><AppIcon name="download" size={13}/>{tr("notes.downloadZip")}</a></footer>
  </div>;
}

export function NotesSyncDialog({ api, notebooks, defaultNotebook, initial = "markdown", flash, onImported, onClose }) {
  const [tab, setTab] = useState(initial);
  const writable = notebooks.filter((notebook) => notebook.access === "owner" || notebook.access === "write");
  const [notebookId, setNotebookId] = useState(() => (writable.some((item) => item.id === defaultNotebook) ? defaultNotebook : writable.find((item) => item.personal)?.id || writable[0]?.id || ""));
  const source = SOURCES.find((item) => item.id === tab) || SOURCES[0];
  const fallback = writable.find((item) => item.personal)?.id || writable[0]?.id || "";
  useEffect(() => { if (!notebookId && fallback) setNotebookId(fallback); }, [notebookId, fallback]);
  return <Modal className="nyi" size="lg" phone="full" title={tr("notes.importExport")} description={tr(source.hint)} onClose={onClose} noBody>
    <div className="nyi-body">
      <nav className="nyi-tabs" role="tablist" aria-label={tr("common.source")}>
        {SOURCES.map((item) => <button type="button" role="tab" key={item.id} aria-selected={item.id === tab} className={item.id === "export" ? "nyi-tab-export" : undefined} onClick={() => setTab(item.id)}><AppIcon name={item.icon} size={14}/><span>{tr(item.label)}</span></button>)}
      </nav>
      {tab === "onenote" ? <OneNote key={notebookId ? "ready" : "wait"} api={api} notebooks={writable} defaultNotebook={notebookId} onImported={onImported} flash={flash}/>
        : tab === "export" ? <Export notebooks={notebooks}/>
        : tab === "obsidian" ? <div className="nyi-pane nyi-stack">
          <VaultSync api={api} notebooks={writable} defaultNotebook={notebookId} onImported={onImported}/>
          <h4 className="nyi-sub">{tr("notes.importOnce")}</h4>
          <FileImport api={api} source={source} notebooks={writable} notebookId={notebookId} onNotebook={setNotebookId} onImported={onImported}/>
        </div>
        : <FileImport api={api} source={source} notebooks={writable} notebookId={notebookId} onNotebook={setNotebookId} onImported={onImported}/>}
    </div>
  </Modal>;
}
