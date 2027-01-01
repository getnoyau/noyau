// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./vault.css";
import { lazyPart } from "./lazy-component.jsx";
import { tr, trCount, LOCALE, trKey } from "./i18n.js";
import { RefusedSaves, useRefusedSaves, useStillOpen } from "./ui/refused-saves.jsx";
import { noyauConfirm } from "./dialog-host.jsx";
import { NoyauLoading } from "./noyau-loader.jsx";
import { downloadBase64, fromBase64, toBase64 } from "./vault-bytes.js";
import { VaultTransferPanel } from "./vault-transfer.jsx";
import { BitwardenExportSheet } from "./vault-bitwarden-sheet.jsx";
import { DeletedList, DeleteEntryDialog, ExposedNotice, PreviousValuesDialog, deletedEntries, withKeptRoom } from "./vault-kept.jsx";
import { onVaultEntryAsked, takeVaultEntry } from "./vault-entry-target.js";
import { TodoCardMenu } from "./todo-card-menu.jsx";

// The duration controls load only once a vault is on screen.
const stayPart = (name) => lazyPart(() => import("./vault-stay.jsx").then((parts) => ({ default: parts[name] })));
const StayField = stayPart("StayField");
const VaultChoice = stayPart("VaultChoice");
const VaultStayDialog = stayPart("VaultStayDialog");
const openUntilText = (until) => (until
  ? tr("vault.openForAgentsUntil", new Date(until).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))
  : tr("vault.openForAgentsUntilRestart"));

// Vault session tokens, one per project: in memory only, lost on page reload.
const sessions = new Map();
export const vaultSessions = sessions;
const REVEAL_MS = 30_000;
const ACTIONS = { setup: trKey("misc.vaultCreated"), unlock: trKey("misc.unlocked"), "unlock-failed": trKey("misc.passwordRefused"), lock: trKey("misc.locked"), create: trKey("misc.entryAdded"), update: trKey("misc.entryUpdated"), delete: trKey("misc.entryDeleted"), reveal: trKey("misc.valueShown"), copy: trKey("misc.valueCopied"), download: trKey("misc.fileDownloaded"), inject: trKey("misc.injectedIntoEnv"), plugin: trKey("vault.sentToPlugin"), request: trKey("misc.requestedAgent"), "password-changed": trKey("misc.masterPasswordChanged"), import: trKey("vault.imported"), export: trKey("vault.exported"), "reauth-failed": trKey("vault.reAuthenticationRefused"), settings: trKey("vault.settingsChanged"), bitwarden: trKey("vault.exportedToBitwarden"), "delete-permanent": trKey("vault.logDeletedPermanently"), restore: trKey("vault.logRestored"), forget: trKey("vault.logForgotten"), "reveal-previous": trKey("vault.logPreviousShown"), "kept-expired": trKey("vault.logExpired"), recovered: trKey("vault.logRecovered"), "exposed-dismissed": trKey("vault.logExposedDone") };

const formatBytes = (bytes) => bytes >= 1024 * 1024 ? tr("common.mb", (bytes / (1024 * 1024)).toFixed(1)) : bytes >= 1024 ? tr("common.kb", (bytes / 1024).toFixed(1)) : tr("common.b", bytes || 0);

const when = (value) => value ? new Date(value).toLocaleString(LOCALE, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

// Keeps the tokens of the vaults one password opened together.
function keepOpened(reply) {
  for (const other of reply.opened || []) sessions.set(other.projectId, other.token);
}

export function LockScreen({ initialized, projectName, onOpen, call }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [stay, setStay] = useState("");
  const [isForAll, setIsForAll] = useState(false);
  const [include, setInclude] = useState([]);
  const [partial, setPartial] = useState(null);
  const callRef = useRef(call);
  callRef.current = call;
  const readStatus = useCallback(() => (initialized ? callRef.current("/status").then(setStatus, () => {}) : undefined), [initialized]);
  useEffect(() => { readStatus(); }, [readStatus]);
  const chosen = stay || status?.stay || "15m";
  const unset = (status?.apart || []).filter((other) => other.isUnset).map((other) => other.projectId);
  const choose = (ids, on) => setInclude((current) => [...current.filter((id) => !ids.includes(id)), ...(on ? ids : [])]);
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!initialized && password !== confirm) return setError(tr("vault.twoPasswordsDoNotMatch"));
    setBusy(true);
    try {
      const reply = await call(initialized ? "/unlock" : "/setup", { method: "POST", body: JSON.stringify(initialized ? { password, ...(stay ? { stay } : {}), isForAll, include } : { password }) });
      keepOpened(reply);
      if (reply.otherPassword?.length || reply.apart?.some((other) => other.wasUnmarked)) setPartial(reply); else onOpen(reply);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); setPassword(""); setConfirm(""); }
  };
  const lockNow = async () => {
    try { await call("/lock", { method: "POST" }); sessions.clear(); await readStatus(); }
    catch (failure) { setError(failure.message); }
  };
  if (partial) return <section className="vault-lock" data-testid="vault-other-password">
    <h2>{tr("vault.vaultOpen")}</h2>
    {partial.otherPassword?.length > 0 && <p>{tr("vault.otherPassword", partial.otherPassword.join(", "))}</p>}
    {partial.apart?.some((other) => other.wasUnmarked) && <p>{tr("vault.keptClosed", partial.apart.filter((other) => other.wasUnmarked).map((other) => other.name).join(", "))}</p>}
    <button type="button" className="vault-primary" autoFocus onClick={() => onOpen(partial)}>{tr("common.continue")}</button>
  </section>;
  return <form className="vault-lock" onSubmit={submit}>
    <div className="vault-lock-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg></div>
    <h2>{initialized ? tr("vault.vaultLocked") : tr("vault.createVault")}</h2>
    <p className="vault-lock-project">{projectName}</p>
    <p>{status?.isOpen ? openUntilText(status.openUntil) : initialized ? tr("vault.onePasswordOpensAll") : tr("vault.chooseMasterPasswordProjectsVault")}</p>
    <input type="password" autoComplete={initialized ? "current-password" : "new-password"} placeholder={tr("vault.masterPassword")} value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
    {!initialized && <input type="password" autoComplete="new-password" placeholder={tr("vault.confirmPasswordInfinitive")} value={confirm} onChange={(event) => setConfirm(event.target.value)} />}
    {initialized && status && <React.Suspense fallback={null}>
      <StayField value={chosen} onChange={setStay} />
      {status.vaultCount > 1 && <VaultChoice text={tr("vault.useForAll")} checked={isForAll} onChange={setIsForAll} />}
      {unset.length > 0 && <p className="vault-first-opening">{tr("vault.firstOpening")}</p>}
      {unset.length > 1 && <VaultChoice text={tr("vault.alsoOpenAll", unset.length)} checked={unset.every((id) => include.includes(id))} onChange={(on) => choose(unset, on)} />}
      {(status.apart || []).map((other) => <VaultChoice key={other.projectId} text={tr("vault.alsoOpen", other.name)} checked={include.includes(other.projectId)} onChange={(on) => choose([other.projectId], on)} />)}
    </React.Suspense>}
    {error && <div className="vault-error">{error}</div>}
    <button type="submit" className="vault-primary" disabled={busy || !password}>{busy ? tr("common.verifying") : initialized ? tr("vault.unlock") : tr("vault.createVault")}</button>
    {status?.openCount > 0 && <button type="button" onClick={lockNow}>{status.openCount > 1 ? tr("vault.lockAll") : tr("vault.lockNow")}</button>}
  </form>;
}

function SecretRow({ entry, secret, call }) {
  const [value, setValue] = useState(null);
  const [note, setNote] = useState("");
  useEffect(() => { if (value === null) return undefined; const timer = setTimeout(() => setValue(null), REVEAL_MS); return () => clearTimeout(timer); }, [value]);
  const fetchValue = (action) => call(`/entries/${entry.id}/reveal`, { method: "POST", body: JSON.stringify({ name: secret.name, action }) });
  const copy = async () => {
    try { const result = await fetchValue("copy"); await navigator.clipboard.writeText(result.value); setNote(tr("common.copied")); }
    catch (failure) { setNote(failure.message); }
    setTimeout(() => setNote(""), 2500);
  };
  return <div className="vault-secret">
    <span className="vault-secret-name" title={secret.name}>{secret.name}</span>
    <code className={`vault-secret-value ${value === null ? "masked" : ""}`}>{!secret.filled ? tr("vault.fill2") : value ?? "••••••••••••"}</code>
    <div className="vault-secret-actions">
      {secret.filled && <>
        <button type="button" onClick={async () => { if (value !== null) return setValue(null); try { setValue((await fetchValue("reveal")).value); } catch (failure) { setNote(failure.message); } }}>{value === null ? tr("common.show") : tr("common.hide")}</button>
        <button type="button" onClick={copy}>{tr("common.copy")}</button>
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
      downloadBase64(result.name || file.name, result.mime, result.data);
    } catch (failure) { onError?.(failure.message); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    setBusy(true);
    try {
      const result = await fetchFile();
      await navigator.clipboard.writeText(new TextDecoder().decode(fromBase64(result.data)));
      setNote(tr("common.copied"));
      setTimeout(() => setNote(""), 2500);
    } catch (failure) { onError?.(failure.message); }
    finally { setBusy(false); }
  };
  return <div className="vault-secret vault-file">
    <span className="vault-secret-name" title={file.name}><span className="vault-file-tag">{tr("common.file")}</span><span className="vault-file-label">{file.name}</span></span>
    <code className="vault-secret-value masked">{formatBytes(file.size)}</code>
    <div className="vault-secret-actions">
      {TEXT_FILE.test(file.name) && <button type="button" disabled={busy} onClick={copy}>{tr("common.copy")}</button>}
      <button type="button" disabled={busy} onClick={download}>{busy ? tr("vault.downloading") : tr("common.download")}</button>
    </div>
    {note && <span className="vault-secret-note">{note}</span>}
  </div>;
}

function EntryEditor({ entry, call, onDone, refused, asksUrl = false }) {
  const stillOpen = useStillOpen();
  const [form, setForm] = useState(() => ({ service: entry?.service || "", username: entry?.username || "", url: entry?.url || "", notes: entry?.notes || "" }));
  const [secrets, setSecrets] = useState(() => entry?.secrets.length ? entry.secrets.map((secret) => ({ name: secret.name, original: secret.name, filled: secret.filled, value: "" })) : [{ name: tr("vault.password"), value: "", filled: false }]);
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
      if (file.size > 2 * 1024 * 1024) { setError(tr("vault.fileTooLarge2Mb", file.name)); continue; }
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
        // Do not create a phantom "password · to fill in" secret when only saving files or notes.
        if (!secret.original && !secret.filled && !secret.value && name === "mot de passe") return false;
        return true;
      });
      const values = Object.fromEntries(kept.map((secret) => [secret.name.trim(), secret.value]));
      // Renaming a secret without a new value would lose the old one: require it.
      const renamed = kept.filter((secret) => secret.original && secret.original !== secret.name.trim());
      if (renamed.some((secret) => !secret.value)) throw new Error(tr("vault.renameSecretAlsoEnterValue"));
      const keptNames = new Set(kept.map((secret) => secret.name.trim()));
      const remove = (entry?.secrets || []).map((secret) => secret.name).filter((name) => !keptNames.has(name));
      const newFiles = files.filter((file) => !file.existing && file.data).map(({ name, mime, data }) => ({ name, mime, data }));
      await call("/entries", { method: "POST", body: JSON.stringify({ id: entry?.id, ...form, values, remove, files: newFiles, removeFiles: removedFiles }) });
      refused.settle(entry?.id || "new");
      onDone(true);
    } catch (failure) {
      // 423: the vault has just locked itself, which closes this form.
      if (stillOpen.current && failure.status !== 423) setError(failure.message);
      else refused.add({ id: entry?.id || "new", name: form.service, reason: failure.message, secrets: secrets.map((secret) => secret.value) });
    }
    finally { setBusy(false); }
  };
  return <form className="vault-editor" autoComplete="off" onSubmit={save}>
    <h3>{entry ? tr("common.edit2", entry.service) : tr("vault.newEntry")}</h3>
    <div className="vault-grid">
      <label>{tr("common.service")}<input value={form.service} onChange={set("service")} placeholder="YouTube, Instagram, Google Cloud…" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" autoFocus required /></label>
      <label>{tr("common.login")}<input value={form.username} onChange={set("username")} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder={tr("vault.emailUsername")} /></label>
      <label>{tr("common.url")}<input value={form.url} onChange={set("url")} autoFocus={asksUrl} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder="https://" />{asksUrl && <small>{tr("vault.urlAsked")}</small>}</label>
    </div>
    <label>{tr("common.notes")}<textarea rows={2} value={form.notes} onChange={set("notes")} /></label>
    <div className="vault-editor-secrets">
      <div className="vault-editor-head">{tr("vault.secretValues")}<small>{tr("vault.leaveEmptyKeepCurrentValue")}</small></div>
      {secrets.map((secret, index) => <div className="vault-editor-secret" key={index}>
        <input value={secret.name} onChange={(event) => setSecret(index, { name: event.target.value })} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" placeholder={tr("vault.namePasswordApiKey")} />
        <input type="text" className="vault-secret-input" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" spellCheck={false} value={secret.value} onChange={(event) => setSecret(index, { value: event.target.value })} placeholder={secret.filled ? tr("vault.unchanged") : tr("vault.value")} />
        <button type="button" title={tr("common.remove")} onClick={() => setSecrets((current) => current.filter((_, i) => i !== index))}>×</button>
      </div>)}
      <button type="button" className="vault-link" onClick={() => setSecrets((current) => [...current, { name: "", value: "", filled: false }])}>+ {tr("vault.addValue")}</button>
    </div>
    <div className="vault-editor-secrets" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void pickFiles(event.dataTransfer?.files); }}>
      <div className="vault-editor-head">{tr("vault.encryptedFiles")}<small>{tr("vault.p8KeysCertificatesJson2")}</small></div>
      {files.map((file) => <div className="vault-editor-file" key={file.name}>
        <span>{file.name}</span>
        <small>{formatBytes(file.size)}</small>
        <button type="button" title={tr("common.remove")} onClick={() => removeFile(file.name)}>×</button>
      </div>)}
      <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { void pickFiles(event.target.files); event.target.value = ""; }} />
      <div className="vault-editor-drop">
        <span>{tr("vault.dropFileHereChooseOne")}</span>
        <button type="button" className="vault-link" onClick={() => fileInputRef.current?.click()}>+ {tr("vault.addFile")}</button>
      </div>
    </div>
    {error && <div className="vault-error">{error}</div>}
    <div className="vault-editor-actions">
      <button type="button" onClick={() => onDone(false)}>{tr("common.cancel")}</button>
      <button type="submit" className="vault-primary" disabled={busy}>{busy ? tr("common.saving") : tr("common.save")}</button>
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
  const refused = useRefusedSaves();
  const [bitwarden, setBitwarden] = useState(null);
  const [kept, setKept] = useState([]);
  const [deleting, setDeleting] = useState(null);
  const [previousOf, setPreviousOf] = useState(null);
  const [error, setError] = useState("");
  const [isChoosingStay, setIsChoosingStay] = useState(false);
  const [unsaved, setUnsaved] = useState(0);
  const [now, setNow] = useState(Date.now());
  const lockAt = useRef(0);

  const relock = useCallback(() => { sessions.delete(project.id); setIsChoosingStay(false); setBitwarden(null); setEntries([]); setKept([]); setDeleting(null); setPreviousOf(null); setLog([]); setEditing(null); setStatus((current) => current ? { ...current, unlocked: false } : current); }, []);
  const call = useCallback(async (path, options = {}) => {
    try {
      const token = sessions.get(project.id);
      const send = (url) => api(base + url, { ...options, headers: { ...(options.headers || {}), ...(token ? { "X-Noyau-Vault": token } : {}) } });
      const result = await withKeptRoom(send, path);
      if (token && (status?.stay || "15m") === "15m") lockAt.current = Date.now() + (status?.idleMs || 15 * 60_000);
      return result;
    } catch (failure) { if (failure.status === 423) relock(); throw failure; }
  }, [api, base, project.id, relock, status?.idleMs, status?.stay]);

  const load = useCallback(async () => {
    try {
      const next = await call("/status");
      setStatus(next);
      if (!next.unlocked) { sessions.delete(project.id); return; }
      lockAt.current = next.lockAt ? Date.parse(next.lockAt) : 0;
      setNow(Date.now());
      call("/backup").then((result) => setUnsaved(result.count || 0)).catch(() => {});
      const [current, previous] = await Promise.all([call("/entries"), call("/kept").catch((failure) => { setError(failure.message); return {}; })]);
      setEntries(current.entries || []);
      setKept(previous.kept || []);
    } catch (failure) { setError(failure.message); }
  }, [call]);
  useEffect(() => { setStatus(null); setEntries([]); setKept([]); setDeleting(null); setPreviousOf(null); setTab("entries"); load(); }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!status?.unlocked) return undefined;
    const timer = setInterval(() => { setNow(Date.now()); if (lockAt.current && Date.now() > lockAt.current) relock(); }, 1000);
    return () => clearInterval(timer);
  }, [status?.unlocked, relock]);

  useEffect(() => { if (status?.unlocked && tab === "log") call("/log").then((result) => setLog(result.events || [])).catch(() => {}); }, [tab, status?.unlocked, call]);

  // A notification asked for the address of one entry: it opens as soon as the vault is unlocked.
  const [urlAskedOf, setUrlAskedOf] = useState(null);
  useEffect(() => {
    const open = () => { const entry = takeVaultEntry(project.id, entries); if (entry) { setTab("entries"); setEditing(entry); setUrlAskedOf(entry.id); } };
    open();
    return onVaultEntryAsked(open);
  }, [project.id, entries]);

  const readableEntries = entries.filter((entry) => !entry.isUnreadable);
  const visible = entries.filter((entry) => (!query || `${entry.service} ${entry.username} ${entry.url} ${entry.notes}`.toLowerCase().includes(query.toLowerCase())))
    .sort((a, b) => Number(Boolean(b.requestedBy)) - Number(Boolean(a.requestedBy)) || a.service.localeCompare(b.service));

  if (!status) return <div className="vault-view">{error ? <div className="vault-error">{error}</div> : <NoyauLoading size={36} label={tr("common.loading")}/>}</div>;
  if (!status.unlocked) return <div className="vault-view"><RefusedSaves saves={refused} /><LockScreen initialized={status.initialized} projectName={project.name} call={call} onOpen={(result) => { sessions.set(project.id, result.token); load(); }} /></div>;

  const remaining = Math.max(0, Math.round((lockAt.current - now) / 1000));
  const remove = async (entry, { permanent }) => {
    await call(`/entries/${entry.id}${permanent ? "?permanent=1" : ""}`, { method: "DELETE" });
    setDeleting((current) => (current === entry ? null : current));
    setEditing((current) => (current?.id === entry.id ? null : current));
    await load();
  };
  const eraseUnreadable = async (entry) => {
    if (await noyauConfirm(tr("vault.eraseUnreadableAsk", entry.service), { title: tr("vault.deleteTitle", entry.service), confirmLabel: tr("vault.deletePermanently"), tone: "danger" })) await remove(entry, { permanent: true });
  };
  const dismissExposed = async (entry) => { await call(`/entries/${entry.id}/exposed/dismiss`, { method: "POST" }); await load(); };
  const restore = async (record, pick = {}) => {
    const result = await call(`/kept/${record.id}/restore`, { method: "POST", body: JSON.stringify(pick) });
    await load();
    if (result.missing?.length) throw new Error(tr("vault.restoredWithoutFiles", result.missing.join(", ")));
  };
  const forget = async (entryId) => { await call(`/entries/${entryId}/kept`, { method: "DELETE" }); await load(); };
  const orShow = (work) => async (record) => { try { await work(record); } catch (failure) { setError(failure.message); } };
  const deleted = deletedEntries(kept);
  const previousValues = (id) => kept.filter((record) => record.entryId === id && !record.isDeleted);
  const lock = async () => { try { await call("/lock", { method: "POST" }); sessions.clear(); } catch {} relock(); };
  const left = `${remaining >= 3600 ? `${Math.floor(remaining / 3600)}:` : ""}${String(Math.floor(remaining / 60) % 60).padStart(remaining >= 3600 ? 2 : 1, "0")}:${String(remaining % 60).padStart(2, "0")}`;

  return <div className="vault-view">
    <div className="vault-toolbar">
      <div className="vault-tabs">
        <button type="button" className={tab === "entries" ? "active" : ""} onClick={() => setTab("entries")}>{tr("vault.logins")} <b>{entries.length}</b></button>
        {(deleted.length > 0 || tab === "deleted") && <button type="button" className={tab === "deleted" ? "active" : ""} onClick={() => setTab("deleted")}>{tr("vault.recentlyDeleted")} <b>{deleted.length}</b></button>}
        <button type="button" className={tab === "transfer" ? "active" : ""} onClick={() => setTab("transfer")}>{tr("vault.importExport")}</button>
        <button type="button" className={tab === "log" ? "active" : ""} onClick={() => setTab("log")}>{tr("common.log")}</button>
      </div>
      {tab === "entries" && <>
        <input className="vault-search" type="search" placeholder={tr("common.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="vault-primary" onClick={() => setEditing({})}>+ {tr("vault.newEntry")}</button>
        {readableEntries.length > 0 && <TodoCardMenu label={tr("vault.vaultActions")} className="vault-menu" panelClassName="vault-menu-panel">
          <button type="button" onClick={() => setBitwarden({ entries: readableEntries, name: project.name })}>{tr("vault.bitwardenExportAll")}</button>
        </TodoCardMenu>}
      </>}
      <button type="button" className="vault-timer" title={tr("vault.howLongOpen")} onClick={() => setIsChoosingStay(true)}>{status.stay === "restart" ? tr("vault.openUntilRestart") : tr("vault.locks", left)}</button>
      <button type="button" onClick={lock}>{status.openCount > 1 ? tr("vault.lockAll") : tr("vault.lockNow")}</button>
    </div>
    <RefusedSaves saves={refused} />
    {unsaved > 0 && tab === "entries" && <button type="button" className="vault-unsaved" onClick={() => setTab("transfer")}>{trCount(unsaved, "vault.notBackedUpOne", "vault.notBackedUp")}</button>}
    {error && <div className="vault-error" onClick={() => setError("")}>{error}</div>}
    {editing && <EntryEditor key={editing.id || "new"} entry={editing.id ? editing : null} call={call} refused={refused} asksUrl={Boolean(editing.id) && urlAskedOf === editing.id} onDone={(saved) => { setEditing((current) => (current === editing ? null : current)); if (saved) load(); }} />}
    {tab === "entries" && <>
      {!visible.length && !editing && <div className="vault-empty">{entries.length ? tr("vault.noMatchingEntry") : tr("vault.vaultEmptyAddFirstLogin")}</div>}
      <div className="vault-list">
        {visible.map((entry) => <article key={entry.id} className={`vault-card ${entry.requestedBy ? "requested" : ""}`}>
          <header>
            <div>
              <h3>{entry.service}</h3>
              {entry.requestedBy && <span className="vault-badge" title={entry.requestedBy.note || ""}>{tr("vault.requested", entry.requestedBy.agent || tr("vault.agent"))}</span>}
            </div>
            {!entry.isUnreadable && <div className="vault-card-actions">
              <button type="button" onClick={() => setEditing(entry)}>{entry.requestedBy ? tr("vault.fill") : tr("common.edit")}</button>
              <TodoCardMenu label={tr("vault.entryActions", entry.service)} className="vault-menu" panelClassName="vault-menu-panel">
                <button type="button" onClick={() => setBitwarden({ entries: [entry], name: entry.service })}>{tr("vault.bitwardenExport")}</button>
                {previousValues(entry.id).length > 0 && <button type="button" onClick={() => setPreviousOf(entry)}>{tr("vault.previousValues")}</button>}
                <button type="button" className="danger" onClick={() => setDeleting(entry)}>{tr("common.delete")}</button>
              </TodoCardMenu>
            </div>}
            {entry.isUnreadable && <div className="vault-card-actions"><button type="button" className="danger" onClick={() => orShow(eraseUnreadable)(entry)}>{tr("vault.deletePermanently")}</button></div>}
          </header>
          {entry.isExposed && <ExposedNotice onDone={orShow(() => dismissExposed(entry))} />}
          {entry.isUnreadable && <p className="vault-notes">{tr("vault.unreadableEntry")}</p>}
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
    {bitwarden && <BitwardenExportSheet entries={bitwarden.entries} name={bitwarden.name} call={call} onClose={() => setBitwarden(null)} />}
    {deleting && <DeleteEntryDialog key={deleting.id} entry={deleting} onDelete={(choice) => remove(deleting, choice)} onClose={() => setDeleting(null)} />}
    {isChoosingStay && <React.Suspense fallback={null}><VaultStayDialog status={status} call={call} onSaved={load} onClose={() => setIsChoosingStay(false)} /></React.Suspense>}
    {previousOf && <PreviousValuesDialog key={previousOf.id} entry={entries.find((entry) => entry.id === previousOf.id) || previousOf} records={previousValues(previousOf.id)} call={call} onRestore={restore} onForget={() => forget(previousOf.id)} onClose={() => setPreviousOf(null)} />}
    {tab === "deleted" && <DeletedList records={deleted} onRestore={orShow(restore)} onForget={orShow((record) => forget(record.entryId))} />}
    {tab === "transfer" && <VaultTransferPanel call={call} projectId={project.id} tokens={sessions} onImported={load} onExported={load} />}
    {tab === "log" && <div className="vault-log">
      {!log.length && <div className="vault-empty">{tr("vault.noAccessYet")}</div>}
      {log.map((event, index) => <div key={index} className={`vault-log-row ${event.action}`}>
        <time>{when(event.at)}</time>
        <span className="vault-log-actor">{event.actor}</span>
        <span>{tr(ACTIONS[event.action] || event.action)}</span>
        <span className="vault-log-detail">{[event.service, event.action === "recovered" && event.entries.map((entry) => entry.service).join(", "), event.secret, event.envKey && `→ ${event.envKey}`, event.file, event.format, event.action === "import" && tr("vault.importCounts", { created: event.created || 0, updated: event.updated || 0, skipped: event.skipped || 0 }), event.action === "export" && tr("vault.exportCount", event.entries || 0)].filter(Boolean).join(" · ")}</span>
      </div>)}
    </div>}
  </div>;
}
