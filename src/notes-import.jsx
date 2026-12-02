// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, trKey } from "./i18n.js";
import { relativeDate } from "./relative-date.js";
import { forgetVaultHandle, localVaultSupported, pickVault, saveVaultHandle, syncLocalVault, vaultPermission, loadVaultHandle } from "./obsidian-local.js";
import { Modal } from "./ui/modal.jsx";
import "./notes-import.css";

const SOURCES = [
  { id: "markdown", icon: "file", label: "Markdown", hint: "Fichiers .md avec leurs images, ou une archive .zip qui les contient." },
  { id: "obsidian", icon: "folder", label: "Obsidian", hint: "Synchroniser un coffre dans les deux sens, ou l'importer une fois : dossiers, étiquettes, liens et pièces jointes sont repris." },
  { id: "notion", icon: "archive", label: "Notion", hint: "L'export « Markdown & CSV » de Notion, en .zip." },
  { id: "enex", icon: "note", label: "Evernote", hint: "Un ou plusieurs fichiers .enex exportés depuis Evernote." },
  { id: "onenote", icon: "refresh", label: "OneNote", hint: "Synchronisation avec une section OneNote via Microsoft." },
  { id: "export", icon: "download", label: "Exporter", hint: "Toutes vos notes en Markdown, avec leurs images, prêtes pour Obsidian." },
];
const ACCEPT = { markdown: ".md,.markdown,.txt,.zip,image/*,.pdf", notion: ".zip,.md", enex: ".enex,.zip" };

function count(result, vault) {
  const parts = [[result.created, trKey("{0} créée"), trKey("{0} créées")], [result.updated, trKey("{0} mise à jour"), trKey("{0} mises à jour")], [result.unchanged, trKey("{0} inchangée"), trKey("{0} inchangées")], vault ? [result.pushed, trKey("{0} écrite dans le coffre"), trKey("{0} écrites dans le coffre")] : [result.pushed, trKey("{0} envoyée vers OneNote"), trKey("{0} envoyées vers OneNote")], [result.trashed, trKey("{0} mise à la corbeille"), trKey("{0} mises à la corbeille")], [result.attachments, trKey("{0} image ou pièce jointe"), trKey("{0} images ou pièces jointes")]];
  return parts.filter(([value]) => value).map(([value, one, many]) => trCount(value, one, many)).join(" · ") || tr("Rien à faire : tout est déjà à jour.");
}

function Report({ result, vault = false }) {
  if (!result) return null;
  const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
  return <div className="nyi-report" role="status">
    <p><AppIcon name="check" size={14}/>{count(result, vault)}</p>
    {conflicts.length > 0 && <details open><summary><AppIcon name="alert" size={13}/>{vault ? trCount(conflicts.length, "{0} conflit : modifiée des deux côtés, Noyau garde sa version et une copie « conflit Noyau » est écrite dans le coffre", "{0} conflits : modifiées des deux côtés, Noyau garde ses versions et des copies « conflit Noyau » sont écrites dans le coffre") : trCount(conflicts.length, "{0} conflit : note modifiée dans Noyau depuis le dernier import, laissée telle quelle", "{0} conflits : notes modifiées dans Noyau depuis le dernier import, laissées telles quelles")}</summary><ul>{conflicts.slice(0, 20).map((entry, index) => <li key={index}>{(vault ? entry.path : entry.title) || entry.title || entry.path || tr("Sans titre")}</li>)}</ul></details>}
    {result.errors?.length > 0 && <details><summary><AppIcon name="alert" size={13}/>{trCount(result.errors.length, "{0} élément ignoré", "{0} éléments ignorés")}</summary><ul>{result.errors.slice(0, 20).map((entry, index) => <li key={index}><b>{entry.title || entry.path}</b> {entry.error}</li>)}</ul></details>}
  </div>;
}

function NotebookSelect({ notebooks, value, onChange, label = tr("Carnet de destination") }) {
  return <label className="nyi-field"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}>
    {notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.personal ? tr("Mes notes") : notebook.name}</option>)}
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
      {files.length ? <><b>{trCount(files.length, "{0} fichier prêt", "{0} fichiers prêts")}</b><small>{(size / 1024 / 1024).toFixed(size > 1024 * 1024 ? 1 : 2)} Mo · {tr("cliquer pour changer")}</small></>
        : <><b>{folder ? tr("Choisir le dossier du coffre") : tr("Déposer les fichiers ici")}</b><small>{folder ? tr("ou glissez-y ses fichiers .md") : tr("ou cliquez pour parcourir")}</small></>}
    </button>
    <input ref={input} type="file" hidden multiple accept={folder ? undefined : ACCEPT[source.id]} aria-label={tr("Fichiers à importer")} onChange={(event) => { setFiles([...event.target.files]); setResult(null); event.target.value = ""; }}/>
    <NotebookSelect notebooks={notebooks} value={notebookId} onChange={onNotebook}/>
    <p className="nyi-hint">{tr("Réimporter la même source met à jour les notes déjà importées sans doublon. Une note modifiée dans Noyau entre-temps n'est jamais écrasée.")}</p>
    {error && <p className="nyn-error" role="alert">{error}</p>}
    <Report result={result}/>
    <footer><button type="button" className="ny-btn ny-btn--primary" disabled={!files.length || busy} onClick={run}>{busy ? tr("Import en cours…") : tr("Importer")}</button></footer>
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
  if (!status) return <div className="nyi-pane nyi-loading">{error ? <p className="nyn-error" role="alert">{error}</p> : <p className="nyn-muted">{tr("Chargement…")}</p>}</div>;
  const linked = new Set(status.links.map((link) => link.sectionId));
  const nameOf = (id) => { const notebook = notebooks.find((item) => item.id === id); return notebook ? (notebook.personal ? tr("Mes notes") : notebook.name) : tr("Carnet supprimé"); };
  const setup = !status.configured || editing;

  return <div className="nyi-pane">
    {setup ? <section className="nyi-card">
      <h4>{tr("1. Application Microsoft")}</h4>
      <p className="nyi-hint">{tr("Enregistrez une application dans le portail Azure (Microsoft Entra), type « Applications mobiles et de bureau », avec les autorisations déléguées Notes.ReadWrite et offline_access, puis collez son identifiant ici.")}</p>
      <label className="nyi-field"><span>{tr("URI de redirection à déclarer")}</span><span className="nyi-copy"><code>{status.redirectUri}</code><button type="button" className="nyn-icon" aria-label={tr("Copier l'URI de redirection")} onClick={async () => { try { await navigator.clipboard.writeText(status.redirectUri); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* presse-papiers refusé */ } }}><AppIcon name={copied ? "check" : "copy"} size={13}/></button></span></label>
      <div className="nyi-row">
        <label className="nyi-field nyi-grow"><span>{tr("ID d'application (client)")}</span><input value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} autoComplete="off"/></label>
        <label className="nyi-field"><span>{tr("Locataire")}</span><input value={tenant} onChange={(event) => setTenant(event.target.value)} placeholder="common" spellCheck={false} autoComplete="off"/></label>
      </div>
      <footer>
        {editing && <button type="button" className="ny-btn" onClick={() => { setEditing(false); setClientId(status.clientId); setTenant(status.tenant); }}>{tr("Annuler")}</button>}
        <button type="button" className="ny-btn ny-btn--primary" disabled={!clientId.trim() || Boolean(busy)} onClick={() => act("config", async () => { setStatus({ ...(await api("/api/notes-sync/onenote/config", { method: "PUT", body: JSON.stringify({ clientId, tenant }) })) }); setEditing(false); })}>{tr("Enregistrer")}</button>
      </footer>
    </section> : !status.connected ? <section className="nyi-card nyi-connect">
      <div><h4>{tr("2. Connexion au compte Microsoft")}</h4><p className="nyi-hint">{status.lastError || tr("Noyau ouvre la page de connexion Microsoft. Le jeton obtenu est chiffré sur le serveur et n'est jamais affiché.")}</p></div>
      <footer>
        <button type="button" className="ny-btn" onClick={() => setEditing(true)}>{tr("Modifier l'application")}</button>
        <button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy)} onClick={() => act("connect", async () => { const { url } = await api("/api/notes-sync/onenote/connect", { method: "POST", body: "{}" }); window.location.assign(url); })}><AppIcon name="external" size={13}/>{tr("Se connecter à Microsoft")}</button>
      </footer>
    </section> : <>
      <section className="nyi-account">
        <span className="nyi-avatar" aria-hidden="true">{(status.account?.name || "M").slice(0, 1).toUpperCase()}</span>
        <span><b>{status.account?.name || tr("Compte Microsoft")}</b><small>{status.account?.email || ""}{status.connectedAt ? ` · ${tr("connecté {0}", relativeDate(status.connectedAt))}` : ""}</small></span>
        <button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={() => act("disconnect", async () => { setStatus({ ...status, ...(await api("/api/notes-sync/onenote", { method: "DELETE" })) }); setTree(null); })}>{tr("Déconnecter")}</button>
      </section>
      {status.links.length > 0 && <ul className="nyi-links" aria-label={tr("Sections reliées")}>
        {status.links.map((link) => <li key={link.id}>
          <div className="nyi-link-head">
            <span><b>{link.notebookName ? `${link.notebookName} › ` : ""}{link.sectionName}</b><small>{tr("vers {0}", nameOf(link.noyauNotebookId))} · {link.lastSync ? tr("synchronisée {0}", relativeDate(link.lastSync)) : tr("jamais synchronisée")}{link.pageCount ? ` · ${trCount(link.pageCount, "{0} page", "{0} pages")}` : ""}</small></span>
            <button type="button" className="nyn-icon" aria-label={tr("Synchroniser {0}", link.sectionName)} title={tr("Synchroniser maintenant")} disabled={busy === link.id} onClick={() => act(link.id, async () => { const value = await api(`/api/notes-sync/onenote/links/${link.id}/sync`, { method: "POST", body: "{}" }); setResult(value); onImported(); await load(); })}><span className={busy === link.id ? "nyi-spin" : undefined}><AppIcon name="refresh" size={14}/></span></button>
            <button type="button" className="nyn-icon" aria-label={tr("Délier {0}", link.sectionName)} title={tr("Délier (les notes restent dans Noyau)")} onClick={() => act(`rm-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "DELETE" })) }))}><AppIcon name="trash" size={13}/></button>
          </div>
          <div className="nyi-link-opts">
            <Toggle checked={link.auto} label={tr("Automatique")} hint={tr("toutes les heures")} onChange={(auto) => act(`auto-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ auto }) })) }))}/>
            <Toggle checked={link.push} label={tr("Envoyer vers OneNote")} hint={tr("les notes Noyau du carnet")} onChange={(value) => act(`push-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/onenote/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ push: value }) })) }))}/>
          </div>
          {link.lastError && <p className="nyn-error">{link.lastError}</p>}
          {link.lastResult?.conflicts > 0 && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{trCount(link.lastResult.conflicts, "{0} conflit au dernier passage : la version de Noyau a été gardée.", "{0} conflits au dernier passage : la version de Noyau a été gardée.")}</p>}
        </li>)}
      </ul>}
      <section className="nyi-card">
        <h4>{status.links.length ? tr("Relier une autre section") : tr("Relier une section")}</h4>
        {!tree ? <p className="nyn-muted">{tr("Lecture des carnets OneNote…")}</p> : <>
          <div className="nyi-row">
            <label className="nyi-field nyi-grow"><span>{tr("Section OneNote")}</span><select value={section} onChange={(event) => setSection(event.target.value)}>
              <option value="">{tr("Choisir…")}</option>
              {tree.map((notebook) => <optgroup key={notebook.id} label={notebook.name}>{notebook.sections.map((item) => <option key={item.id} value={item.id} disabled={linked.has(item.id)}>{item.name}{linked.has(item.id) ? ` · ${tr("reliée")}` : ""}</option>)}</optgroup>)}
            </select></label>
            <NotebookSelect notebooks={notebooks} value={target} onChange={setTarget} label={tr("Carnet Noyau")}/>
          </div>
          <Toggle checked={push} onChange={setPush} label={tr("Envoyer aussi les notes Noyau vers OneNote")} hint={tr("Sinon, OneNote reste la source et Noyau importe.")}/>
          <footer><button type="button" className="ny-btn ny-btn--primary" disabled={!section || Boolean(busy)} onClick={() => act("link", async () => {
            const { link } = await api("/api/notes-sync/onenote/links", { method: "POST", body: JSON.stringify({ sectionId: section, notebookId: target, push }) });
            setSection(""); setPush(false);
            await load();
            setBusy(link.id);
            const value = await api(`/api/notes-sync/onenote/links/${link.id}/sync`, { method: "POST", body: "{}" });
            setResult(value); onImported(); await load();
          })}>{busy === "link" ? tr("Liaison…") : tr("Relier et synchroniser")}</button></footer>
        </>}
      </section>
    </>}
    {error && <p className="nyn-error" role="alert">{error}</p>}
    <Report result={result}/>
    <p className="nyi-hint">{tr("Les pages modifiées dans OneNote sont réimportées ; une note changée des deux côtés n'est jamais écrasée. Les pages nées dans OneNote ne sont pas réécrites depuis Noyau.")}</p>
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
  const onProgress = (step) => setProgress(step.step === "list" ? tr("Lecture du coffre…") : step.step === "upload" ? tr("Envoi des fichiers ({0}/{1})…", step.done, step.total) : tr("Écriture dans le coffre…"));
  const runLocal = async (link, handle) => {
    let root = handle || await loadVaultHandle(link.id);
    if (!root) { root = await pickVault(); await saveVaultHandle(link.id, root); }
    if (await vaultPermission(root, true) !== "granted") throw new Error(tr("Accès au dossier refusé : autorisez la lecture et l'écriture pour synchroniser."));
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
  if (!status) return <section className="nyi-card nyi-vaults">{error ? <p className="nyn-error" role="alert">{error}</p> : <p className="nyn-muted">{tr("Chargement…")}</p>}</section>;
  const nameOf = (id) => { const notebook = notebooks.find((item) => item.id === id); return notebook ? (notebook.personal ? tr("Mes notes") : notebook.name) : tr("Carnet supprimé"); };
  const linked = new Set(status.links.map((link) => link.notebookId));
  return <section className="nyi-card nyi-vaults" aria-label={tr("Synchroniser un coffre")}>
    <h4>{tr("Synchroniser un coffre")}</h4>
    <p className="nyi-hint">{tr("Les changements vont dans les deux sens. Une note modifiée des deux côtés n'est jamais écrasée : une copie « conflit Noyau » est écrite dans le coffre. Les suppressions vont à la corbeille.")}</p>
    {status.links.length > 0 && <ul className="nyi-links" aria-label={tr("Coffres reliés")}>
      {status.links.map((link) => {
        const lost = link.mode === "browser" && supported && !handles[link.id];
        return <li key={link.id}>
          <div className="nyi-link-head">
            <span><b>{link.name}</b><small>{link.mode === "server" ? tr("Sur le serveur") : tr("Sur un ordinateur")} · {tr("vers {0}", nameOf(link.notebookId))} · {link.lastSync ? tr("synchronisé {0}", relativeDate(link.lastSync)) : tr("jamais synchronisé")}{link.noteCount ? ` · ${trCount(link.noteCount, "{0} note", "{0} notes")}` : ""}</small></span>
            {(link.mode === "server" || supported) && <button type="button" className="nyn-icon" aria-label={tr("Synchroniser {0}", link.name)} title={tr("Synchroniser maintenant")} disabled={Boolean(busy)} onClick={() => (lost ? repick(link) : sync(link))}><span className={busy === link.id ? "nyi-spin" : undefined}><AppIcon name="refresh" size={14}/></span></button>}
            <button type="button" className="nyn-icon" aria-label={tr("Délier {0}", link.name)} title={tr("Délier (les notes et le coffre restent intacts)")} disabled={Boolean(busy)} onClick={() => act(`rm-${link.id}`, async () => { setStatus({ ...status, ...(await api(`/api/notes-sync/obsidian/links/${link.id}`, { method: "DELETE" })) }); await forgetVaultHandle(link.id); })}><AppIcon name="trash" size={13}/></button>
          </div>
          {link.mode === "server" && link.path && <code className="nyi-path">{link.path}</code>}
          <div className="nyi-link-opts">
            <Toggle checked={link.auto} label={tr("Automatique")} hint={link.mode === "server" ? tr("dès qu'un fichier change") : tr("à l'ouverture des Notes")} onChange={(auto) => act(`auto-${link.id}`, async () => setStatus({ ...status, ...(await api(`/api/notes-sync/obsidian/links/${link.id}`, { method: "PATCH", body: JSON.stringify({ auto }) })) }))}/>
          </div>
          {lost && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{tr("Dossier non retrouvé sur ce navigateur : synchroniser demandera de le choisir à nouveau.")}</p>}
          {link.lastError && <p className="nyn-error">{link.lastError}</p>}
          {link.lastResult?.conflicts > 0 && <p className="nyi-warn"><AppIcon name="alert" size={12}/>{trCount(link.lastResult.conflicts, "{0} conflit au dernier passage : la version de Noyau a été gardée.", "{0} conflits au dernier passage : la version de Noyau a été gardée.")}</p>}
        </li>;
      })}
    </ul>}
    <NotebookSelect notebooks={notebooks} value={target} onChange={setTarget} label={tr("Carnet Noyau")}/>
    {linked.has(target) && <p className="nyi-hint">{tr("Ce carnet est déjà relié à un coffre : choisissez-en un autre.")}</p>}
    {supported ? <footer><button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy) || !target || linked.has(target)} onClick={linkLocal}><AppIcon name="folder" size={13}/>{busy === "local" ? tr("Liaison…") : tr("Choisir le coffre sur cet ordinateur")}</button></footer>
      : <p className="nyi-warn" role="note"><AppIcon name="alert" size={12}/>{tr("Ce navigateur ne permet pas de relier un dossier (Safari, Firefox et téléphones). Utilisez Chrome ou Edge sur ordinateur, ou importez le coffre en .zip ci-dessous.")}</p>}
    {status.admin && <details className="nyi-server">
      <summary><AppIcon name="chevron" size={13}/><span>{tr("Coffre sur le serveur (administrateur)")}</span></summary>
      <div className="nyi-server-body">
      <p className="nyi-hint">{tr("Un dossier du serveur tenu à jour par Syncthing ou Obsidian Sync, dans une racine autorisée. Le dossier personnel entier, les données de Noyau et les dossiers cachés sont refusés.")}</p>
      <label className="nyi-field"><span>{tr("Racines autorisées (une par ligne)")}</span><textarea rows={2} value={roots} onChange={(event) => setRoots(event.target.value)} placeholder="/srv/obsidian" spellCheck={false}/></label>
      <footer><button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={() => act("roots", async () => setStatus({ ...status, ...(await api("/api/notes-sync/obsidian/roots", { method: "PUT", body: JSON.stringify({ roots: roots.split("\n") }) })) }))}>{tr("Enregistrer les racines")}</button></footer>
      <label className="nyi-field"><span>{tr("Chemin du coffre sur le serveur")}</span><input value={serverPath} onChange={(event) => setServerPath(event.target.value)} placeholder="/srv/obsidian/Mon coffre" spellCheck={false} autoComplete="off"/></label>
      <footer><button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy) || !serverPath.trim() || !target || linked.has(target) || !(status.roots || []).length} onClick={linkServer}>{busy === "server" ? tr("Liaison…") : tr("Relier et synchroniser")}</button></footer>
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
    <label className="nyi-field"><span>{tr("Que faut-il exporter ?")}</span><select value={scope} onChange={(event) => setScope(event.target.value)}>
      <option value="">{tr("Toutes les notes lisibles")}</option>
      {notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.personal ? tr("Mes notes") : notebook.name}</option>)}
    </select></label>
    <ul className="nyi-points">
      <li>{tr("Un dossier par carnet, puis vos dossiers de notes.")}</li>
      <li>{tr("Un fichier .md par note, avec titre, étiquettes et dates en front matter.")}</li>
      <li>{tr("Ouvrable tel quel comme coffre Obsidian, et réimportable dans Noyau.")}</li>
    </ul>
    <footer><a className="ny-btn ny-btn--primary" href={href} download><AppIcon name="download" size={13}/>{tr("Télécharger le .zip")}</a></footer>
  </div>;
}

export function NotesSyncDialog({ api, notebooks, defaultNotebook, initial = "markdown", flash, onImported, onClose }) {
  const [tab, setTab] = useState(initial);
  const writable = notebooks.filter((notebook) => notebook.access === "owner" || notebook.access === "write");
  const [notebookId, setNotebookId] = useState(() => (writable.some((item) => item.id === defaultNotebook) ? defaultNotebook : writable.find((item) => item.personal)?.id || writable[0]?.id || ""));
  const source = SOURCES.find((item) => item.id === tab) || SOURCES[0];
  const fallback = writable.find((item) => item.personal)?.id || writable[0]?.id || "";
  useEffect(() => { if (!notebookId && fallback) setNotebookId(fallback); }, [notebookId, fallback]);
  return <Modal className="nyi" size="lg" phone="full" title={tr("Importer et exporter")} description={tr(source.hint)} onClose={onClose} noBody>
    <div className="nyi-body">
      <nav className="nyi-tabs" role="tablist" aria-label={tr("Source")}>
        {SOURCES.map((item) => <button type="button" role="tab" key={item.id} aria-selected={item.id === tab} className={item.id === "export" ? "nyi-tab-export" : undefined} onClick={() => setTab(item.id)}><AppIcon name={item.icon} size={14}/><span>{tr(item.label)}</span></button>)}
      </nav>
      {tab === "onenote" ? <OneNote key={notebookId ? "ready" : "wait"} api={api} notebooks={writable} defaultNotebook={notebookId} onImported={onImported} flash={flash}/>
        : tab === "export" ? <Export notebooks={notebooks}/>
        : tab === "obsidian" ? <div className="nyi-pane nyi-stack">
          <VaultSync api={api} notebooks={writable} defaultNotebook={notebookId} onImported={onImported}/>
          <h4 className="nyi-sub">{tr("Ou importer une fois")}</h4>
          <FileImport api={api} source={source} notebooks={writable} notebookId={notebookId} onNotebook={setNotebookId} onImported={onImported}/>
        </div>
        : <FileImport api={api} source={source} notebooks={writable} notebookId={notebookId} onNotebook={setNotebookId} onImported={onImported}/>}
    </div>
  </Modal>;
}
