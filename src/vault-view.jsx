// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./vault.css";
import { tr, LOCALE } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import { noyauConfirm } from "./dialog-host.jsx";

// Jetons de session des coffres, un par projet : en mémoire seulement, perdus au rechargement de la page.
const sessions = new Map();
export const vaultSessions = sessions;
const REVEAL_MS = 30_000;
const ACTIONS = { setup: "Coffre créé", unlock: "Déverrouillé", "unlock-failed": "Mot de passe refusé", lock: "Verrouillé", create: "Entrée ajoutée", update: "Entrée modifiée", delete: "Entrée supprimée", reveal: "Valeur affichée", copy: "Valeur copiée", download: "Fichier téléchargé", inject: "Injectée dans un .env", request: "Demandée par un agent", "password-changed": "Mot de passe maître changé" };

const formatBytes = (bytes) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} Mo` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} Ko` : `${bytes || 0} o`;
const toBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const when = (value) => value ? new Date(value).toLocaleString(LOCALE, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

export function LockScreen({ initialized, projectName, onOpen, call }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!initialized && password !== confirm) return setError(tr("Les deux mots de passe ne correspondent pas."));
    setBusy(true);
    try { onOpen(await call(initialized ? "/unlock" : "/setup", { method: "POST", body: JSON.stringify({ password }) })); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); setPassword(""); setConfirm(""); }
  };
  return <form className="vault-lock" onSubmit={submit}>
    <div className="vault-lock-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg></div>
    <h2>{initialized ? tr("Coffre verrouillé") : tr("Créer le coffre")}</h2>
    <p className="vault-lock-project">{projectName}</p>
    <p>{initialized ? tr("Saisis le mot de passe maître de ce projet pour voir et modifier ses identifiants.") : tr("Choisis le mot de passe maître du coffre de ce projet (8 caractères minimum). Il n'est stocké nulle part : s'il est perdu, le contenu du coffre l'est aussi.")}</p>
    <input type="password" autoComplete={initialized ? "current-password" : "new-password"} placeholder={tr("Mot de passe maître")} value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
    {!initialized && <input type="password" autoComplete="new-password" placeholder={tr("Confirmer le mot de passe")} value={confirm} onChange={(event) => setConfirm(event.target.value)} />}
    {error && <div className="vault-error">{error}</div>}
    <button type="submit" className="vault-primary" disabled={busy || !password}>{busy ? tr("Vérification…") : initialized ? tr("Déverrouiller") : tr("Créer le coffre")}</button>
  </form>;
}

function SecretRow({ entry, secret, call }) {
  const [value, setValue] = useState(null);
  const [note, setNote] = useState("");
  useEffect(() => { if (value === null) return undefined; const timer = setTimeout(() => setValue(null), REVEAL_MS); return () => clearTimeout(timer); }, [value]);
  const fetchValue = (action) => call(`/entries/${entry.id}/reveal`, { method: "POST", body: JSON.stringify({ name: secret.name, action }) });
  const copy = async () => {
    try { const result = await fetchValue("copy"); await navigator.clipboard.writeText(result.value); setNote(tr("Copié")); }
    catch (failure) { setNote(failure.message); }
    setTimeout(() => setNote(""), 2500);
  };
  return <div className="vault-secret">
    <span className="vault-secret-name" title={secret.name}>{secret.name}</span>
    <code className={`vault-secret-value ${value === null ? "masked" : ""}`}>{!secret.filled ? tr("à renseigner") : value ?? "••••••••••••"}</code>
    <div className="vault-secret-actions">
      {secret.filled && <>
        <button type="button" onClick={async () => { if (value !== null) return setValue(null); try { setValue((await fetchValue("reveal")).value); } catch (failure) { setNote(failure.message); } }}>{value === null ? tr("Afficher") : tr("Masquer")}</button>
        <button type="button" onClick={copy}>{tr("Copier")}</button>
      </>}
    </div>
    {note && <span className="vault-secret-note">{note}</span>}
  </div>;
}

const TEXT_FILE = /\.(p8|pem|key|crt|cer|pub|json|txt|env|ini|conf|yml|yaml|toml|xml)$/i;

function FileRow({ entry, file, call, onError }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const fetchFile = () => call(`/entries/${entry.id}/file`, { method: "POST", body: JSON.stringify({ name: file.name }) });
  const download = async () => {
    setBusy(true);
    try {
      const result = await fetchFile();
      const raw = atob(result.data || "");
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mime || "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url; link.download = result.name || file.name;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { onError?.(failure.message); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    setBusy(true);
    try {
      const result = await fetchFile();
      await navigator.clipboard.writeText(new TextDecoder().decode(Uint8Array.from(atob(result.data || ""), (c) => c.charCodeAt(0))));
      setNote(tr("Copié"));
      setTimeout(() => setNote(""), 2500);
    } catch (failure) { onError?.(failure.message); }
    finally { setBusy(false); }
  };
  return <div className="vault-secret vault-file">
    <span className="vault-secret-name" title={file.name}><span className="vault-file-tag">{tr("Fichier")}</span><span className="vault-file-label">{file.name}</span></span>
    <code className="vault-secret-value masked">{formatBytes(file.size)}</code>
    <div className="vault-secret-actions">
      {TEXT_FILE.test(file.name) && <button type="button" disabled={busy} onClick={copy}>{tr("Copier")}</button>}
      <button type="button" disabled={busy} onClick={download}>{busy ? tr("Téléchargement…") : tr("Télécharger")}</button>
    </div>
    {note && <span className="vault-secret-note">{note}</span>}
  </div>;
}

function EntryEditor({ entry, call, onDone }) {
  const [form, setForm] = useState(() => ({ service: entry?.service || "", username: entry?.username || "", url: entry?.url || "", notes: entry?.notes || "" }));
  const [secrets, setSecrets] = useState(() => entry?.secrets.length ? entry.secrets.map((secret) => ({ name: secret.name, original: secret.name, filled: secret.filled, value: "" })) : [{ name: "mot de passe", value: "", filled: false }]);
  const [files, setFiles] = useState(() => (entry?.files || []).map((file) => ({ name: file.name, size: file.size, mime: file.mime, existing: true })));
  const [removedFiles, setRemovedFiles] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const setSecret = (index, patch) => setSecrets((current) => current.map((secret, i) => i === index ? { ...secret, ...patch } : secret));
  const pickFiles = async (fileList) => {
    setError("");
    const additions = [];
    for (const file of [...(fileList || [])]) {
      if (file.size > 2 * 1024 * 1024) { setError(tr("Fichier « {0} » trop volumineux (2 Mo maximum).", file.name)); continue; }
      const data = toBase64(await file.arrayBuffer());
      additions.push({ name: file.name, size: file.size, mime: file.type || "application/octet-stream", data, existing: false });
    }
    if (!additions.length) return;
    setFiles((current) => {
      const byName = new Map(current.map((item) => [item.name, item]));
      for (const item of additions) byName.set(item.name, item);
      return [...byName.values()];
    });
    setRemovedFiles((current) => current.filter((name) => !additions.some((item) => item.name === name)));
  };
  const removeFile = (name) => {
    setFiles((current) => current.filter((item) => item.name !== name));
    if ((entry?.files || []).some((item) => item.name === name)) setRemovedFiles((current) => [...new Set([...current, name])]);
  };
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const kept = secrets.filter((secret) => {
        const name = secret.name.trim();
        if (!name) return false;
        // Ne pas créer un secret « mot de passe · à renseigner » fantôme quand on enregistre uniquement des fichiers ou des notes.
        if (!secret.original && !secret.filled && !secret.value && name === "mot de passe") return false;
        return true;
      });
      const values = Object.fromEntries(kept.map((secret) => [secret.name.trim(), secret.value]));
      // Renommer un secret sans nouvelle valeur ferait perdre l'ancienne : on l'impose.
      const renamed = kept.filter((secret) => secret.original && secret.original !== secret.name.trim());
      if (renamed.some((secret) => !secret.value)) throw new Error(tr("Pour renommer un secret, saisis aussi sa valeur."));
      const keptNames = new Set(kept.map((secret) => secret.name.trim()));
      const remove = (entry?.secrets || []).map((secret) => secret.name).filter((name) => !keptNames.has(name));
      const newFiles = files.filter((file) => !file.existing && file.data).map(({ name, mime, data }) => ({ name, mime, data }));
      await call("/entries", { method: "POST", body: JSON.stringify({ id: entry?.id, ...form, values, remove, files: newFiles, removeFiles: removedFiles }) });
      onDone(true);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return <form className="vault-editor" autoComplete="off" onSubmit={save}>
    <h3>{entry ? tr("Modifier {0}", entry.service) : tr("Nouvelle entrée")}</h3>
    <div className="vault-grid">
      <label>{tr("Service")}<input value={form.service} onChange={set("service")} placeholder="YouTube, Instagram, Google Cloud…" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" autoFocus required /></label>
      <label>{tr("Identifiant")}<input value={form.username} onChange={set("username")} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder={tr("e-mail ou nom d'utilisateur")} /></label>
      <label>{tr("URL")}<input value={form.url} onChange={set("url")} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder="https://" /></label>
    </div>
    <label>{tr("Notes")}<textarea rows={2} value={form.notes} onChange={set("notes")} /></label>
    <div className="vault-editor-secrets">
      <div className="vault-editor-head">{tr("Valeurs secrètes")}<small>{tr("Laisse vide pour garder la valeur actuelle.")}</small></div>
      {secrets.map((secret, index) => <div className="vault-editor-secret" key={index}>
        <input value={secret.name} onChange={(event) => setSecret(index, { name: event.target.value })} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder={tr("nom (mot de passe, clé API…)")} />
        <input type="text" className="vault-secret-input" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" spellCheck={false} value={secret.value} onChange={(event) => setSecret(index, { value: event.target.value })} placeholder={secret.filled ? tr("inchangée") : tr("valeur")} />
        <button type="button" title={tr("Retirer")} onClick={() => setSecrets((current) => current.filter((_, i) => i !== index))}>×</button>
      </div>)}
      <button type="button" className="vault-link" onClick={() => setSecrets((current) => [...current, { name: "", value: "", filled: false }])}>+ {tr("Ajouter une valeur")}</button>
    </div>
    <div className="vault-editor-secrets" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void pickFiles(event.dataTransfer?.files); }}>
      <div className="vault-editor-head">{tr("Fichiers chiffrés")}<small>{tr("Clés .p8, certificats, JSON… (2 Mo max par fichier)")}</small></div>
      {files.map((file) => <div className="vault-editor-file" key={file.name}>
        <span>{file.name}</span>
        <small>{formatBytes(file.size)}</small>
        <button type="button" title={tr("Retirer")} onClick={() => removeFile(file.name)}>×</button>
      </div>)}
      <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { void pickFiles(event.target.files); event.target.value = ""; }} />
      <div className="vault-editor-drop">
        <span>{tr("Glisse un fichier ici ou sélectionne-le depuis ton ordinateur.")}</span>
        <button type="button" className="vault-link" onClick={() => fileInputRef.current?.click()}>+ {tr("Ajouter un fichier")}</button>
      </div>
    </div>
    {error && <div className="vault-error">{error}</div>}
    <div className="vault-editor-actions">
      <button type="button" onClick={() => onDone(false)}>{tr("Annuler")}</button>
      <button type="submit" className="vault-primary" disabled={busy}>{busy ? tr("Enregistrement…") : tr("Enregistrer")}</button>
    </div>
  </form>;
}

export default function VaultView({ api, project }) {
  const base = `/api/projects/${encodeURIComponent(project.id)}/vault`;
  const [status, setStatus] = useState(null);
  const [entries, setEntries] = useState([]);
  const [tab, setTab] = useState("entries");
  const [log, setLog] = useState([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const lockAt = useRef(0);

  const relock = useCallback(() => { sessions.delete(project.id); setEntries([]); setLog([]); setEditing(null); setStatus((current) => current ? { ...current, unlocked: false } : current); }, []);
  const call = useCallback(async (path, options = {}) => {
    try {
      const token = sessions.get(project.id);
      const result = await api(base + path, { ...options, headers: { ...(options.headers || {}), ...(token ? { "X-Noyau-Vault": token } : {}) } });
      if (token) lockAt.current = Date.now() + (status?.idleMs || 15 * 60_000);
      return result;
    } catch (failure) { if (failure.status === 423) relock(); throw failure; }
  }, [api, base, project.id, relock, status?.idleMs]);

  const load = useCallback(async () => {
    try {
      const next = await call("/status");
      setStatus(next);
      if (!next.unlocked) { sessions.delete(project.id); return; }
      lockAt.current = Date.parse(next.lockAt);
      setEntries((await call("/entries")).entries || []);
    } catch (failure) { setError(failure.message); }
  }, [call]);
  useEffect(() => { setStatus(null); setEntries([]); setTab("entries"); load(); }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!status?.unlocked) return undefined;
    const timer = setInterval(() => { setNow(Date.now()); if (lockAt.current && Date.now() > lockAt.current) relock(); }, 1000);
    return () => clearInterval(timer);
  }, [status?.unlocked, relock]);

  useEffect(() => { if (status?.unlocked && tab === "log") call("/log").then((result) => setLog(result.events || [])).catch(() => {}); }, [tab, status?.unlocked, call]);

  const visible = entries.filter((entry) => (!query || `${entry.service} ${entry.username} ${entry.url} ${entry.notes}`.toLowerCase().includes(query.toLowerCase())))
    .sort((a, b) => Number(Boolean(b.requestedBy)) - Number(Boolean(a.requestedBy)) || a.service.localeCompare(b.service));

  if (!status) return <div className="vault-view">{error ? <div className="vault-error">{error}</div> : <NoyauLoading size={36} label={tr("Chargement…")}/>}</div>;
  if (!status.unlocked) return <div className="vault-view"><LockScreen initialized={status.initialized} projectName={project.name} call={call} onOpen={(result) => { sessions.set(project.id, result.token); lockAt.current = Date.now() + result.idleMs; load(); }} /></div>;

  const remaining = Math.max(0, Math.round((lockAt.current - now) / 1000));
  const remove = async (entry) => { if (!(await noyauConfirm(tr("Supprimer {0} du coffre ?", entry.service), { tone: "danger" }))) return; try { await call(`/entries/${entry.id}`, { method: "DELETE" }); load(); } catch (failure) { setError(failure.message); } };
  const lock = async () => { try { await call("/lock", { method: "POST" }); } catch {} relock(); };

  return <div className="vault-view">
    <div className="vault-toolbar">
      <div className="vault-tabs">
        <button type="button" className={tab === "entries" ? "active" : ""} onClick={() => setTab("entries")}>{tr("Identifiants")} <b>{entries.length}</b></button>
        <button type="button" className={tab === "log" ? "active" : ""} onClick={() => setTab("log")}>{tr("Journal")}</button>
      </div>
      {tab === "entries" && <>
        <input className="vault-search" type="search" placeholder={tr("Rechercher")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="vault-primary" onClick={() => setEditing({})}>+ {tr("Nouvelle entrée")}</button>
      </>}
      <span className="vault-timer" title={tr("Verrouillage automatique après 15 min d'inactivité")}>{tr("Verrouillage dans {0}", `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`)}</span>
      <button type="button" onClick={lock}>{tr("Verrouiller")}</button>
    </div>
    {error && <div className="vault-error" onClick={() => setError("")}>{error}</div>}
    {editing && <EntryEditor entry={editing.id ? editing : null} call={call} onDone={(saved) => { setEditing(null); if (saved) load(); }} />}
    {tab === "entries" && <>
      {!visible.length && !editing && <div className="vault-empty">{entries.length ? tr("Aucune entrée ne correspond.") : tr("Le coffre est vide. Ajoute un premier identifiant, ou laisse un agent le demander avec « vault request ».")}</div>}
      <div className="vault-list">
        {visible.map((entry) => <article key={entry.id} className={`vault-card ${entry.requestedBy ? "requested" : ""}`}>
          <header>
            <div>
              <h3>{entry.service}</h3>
              {entry.requestedBy && <span className="vault-badge" title={entry.requestedBy.note || ""}>{tr("Demandé par {0}", entry.requestedBy.agent || tr("un agent"))}</span>}
            </div>
            <div className="vault-card-actions">
              <button type="button" onClick={() => setEditing(entry)}>{entry.requestedBy ? tr("Renseigner") : tr("Modifier")}</button>
              <button type="button" className="danger" onClick={() => remove(entry)}>{tr("Supprimer")}</button>
            </div>
          </header>
          {(entry.username || entry.url) && <div className="vault-meta">
            {entry.username && <span>{entry.username}</span>}
            {entry.url && <a href={/^https?:\/\//.test(entry.url) ? entry.url : `https://${entry.url}`} target="_blank" rel="noreferrer noopener">{entry.url}</a>}
          </div>}
          {entry.requestedBy?.note && <p className="vault-notes">{entry.requestedBy.note}</p>}
          {entry.notes && <p className="vault-notes">{entry.notes}</p>}
          {entry.secrets.map((secret) => <SecretRow key={secret.name} entry={entry} secret={secret} call={call} />)}
          {(entry.files || []).map((file) => <FileRow key={file.name} entry={entry} file={file} call={call} onError={setError} />)}
        </article>)}
      </div>
    </>}
    {tab === "log" && <div className="vault-log">
      {!log.length && <div className="vault-empty">{tr("Aucune consultation pour l'instant.")}</div>}
      {log.map((event, index) => <div key={index} className={`vault-log-row ${event.action}`}>
        <time>{when(event.at)}</time>
        <span className="vault-log-actor">{event.actor}</span>
        <span>{tr(ACTIONS[event.action] || event.action)}</span>
        <span className="vault-log-detail">{[event.service, event.secret, event.envKey && `→ ${event.envKey}`, event.file].filter(Boolean).join(" · ")}</span>
      </div>)}
    </div>}
  </div>;
}
