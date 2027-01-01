// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import "./vault-transfer.css";
import { lazyPart } from "./lazy-component.jsx";
import { tr } from "./i18n.js";
import { cancelledByUser } from "./passkeys/passkey-client.js";
import { downloadBase64, toBase64 } from "./vault-bytes.js";

// Import, export and server pull of the vault. Values stay on the server: the preview only lists names,
// and exports come back as a file to download.
const BitwardenUpdateCard = lazyPart(() => import("./vault-backup.jsx").then((parts) => ({ default: parts.BitwardenUpdateCard })));
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const STATUS = {
  new: { label: "vault.statusNew", pick: "add" },
  conflict: { label: "vault.statusConflict", pick: "update" },
  duplicate: { label: "vault.statusDuplicate", pick: "skip" },
  repeated: { label: "vault.statusRepeated", pick: "skip" },
};
const EXPORTS = [
  { id: "bitwarden-encrypted", label: "vault.exportBitwardenEncrypted", hint: "vault.exportBitwardenEncryptedHint" },
  { id: "kdbx", label: "vault.exportKdbx", hint: "vault.exportKdbxHint" },
  { id: "bitwarden-json", label: "vault.exportBitwardenPlain", hint: "vault.exportPlainHint", plain: true },
  { id: "csv", label: "vault.exportCsvPlain", hint: "vault.exportPlainHint", plain: true },
];

const FORMATS = { bitwarden: "Bitwarden", "bitwarden-server": "Bitwarden server", kdbx: "KeePass", "keepass-xml": "KeePass XML", "1pux": "1Password", csv: "CSV" };

const defaultChoices = (entries) => Object.fromEntries(entries.map((entry) => [entry.index, STATUS[entry.status]?.pick || "skip"]));

function ImportPreview({ preview, busy, onCommit, onCancel }) {
  const [choices, setChoices] = useState(() => defaultChoices(preview.entries));
  const [query, setQuery] = useState("");
  const counts = useMemo(() => preview.entries.reduce((all, entry) => ({ ...all, [entry.status]: (all[entry.status] || 0) + 1 }), {}), [preview.entries]);
  const chosen = Object.values(choices).filter((choice) => choice !== "skip").length;
  const visible = preview.entries.filter((entry) => !query || `${entry.service} ${entry.username} ${entry.url} ${entry.folder}`.toLowerCase().includes(query.toLowerCase()));
  const toggle = (entry, on) => setChoices((current) => ({ ...current, [entry.index]: on ? (entry.match ? "update" : "add") : "skip" }));
  const setAll = (on) => setChoices(Object.fromEntries(preview.entries.map((entry) => [entry.index, on ? (entry.match ? "update" : "add") : "skip"])));
  return <div className="vault-transfer-preview">
    <div className="vault-transfer-summary">
      <span>{tr("vault.previewFound", { count: preview.entries.length, format: FORMATS[preview.format] || preview.format })}</span>
      {Object.entries(STATUS).filter(([status]) => counts[status]).map(([status, meta]) => <span key={status} className={`vault-transfer-chip ${status}`}>{tr(meta.label)} <b>{counts[status]}</b></span>)}
      {preview.skipped > 0 && <span className="vault-transfer-chip">{tr("vault.previewSkipped", preview.skipped)}</span>}
    </div>
    <div className="vault-transfer-tools">
      <input type="search" placeholder={tr("common.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
      <button type="button" onClick={() => setAll(true)}>{tr("vault.selectAll")}</button>
      <button type="button" onClick={() => setAll(false)}>{tr("vault.selectNone")}</button>
    </div>
    <ul className="vault-transfer-rows">
      {visible.map((entry) => {
        const choice = choices[entry.index];
        return <li key={entry.index} className={`vault-transfer-row ${choice === "skip" ? "skipped" : ""}`}>
          <label className="vault-transfer-pick">
            <input type="checkbox" checked={choice !== "skip"} onChange={(event) => toggle(entry, event.target.checked)} />
            <span className="vault-transfer-name">
              <b>{entry.service}</b>
              <small>{[entry.username, entry.folder].filter(Boolean).join(" · ") || entry.url}</small>
            </span>
          </label>
          <span className="vault-transfer-secrets">{entry.secrets.concat(entry.files).slice(0, 4).map((name) => <code key={name}>{name}</code>)}{entry.secrets.length + entry.files.length > 4 && <code>+{entry.secrets.length + entry.files.length - 4}</code>}</span>
          <span className={`vault-transfer-status ${entry.status}`} title={entry.match ? tr("vault.matchesEntry", entry.match.service) : ""}>{tr(STATUS[entry.status]?.label || entry.status)}</span>
          {entry.match && choice !== "skip"
            ? <select value={choice} aria-label={tr("vault.conflictAction")} onChange={(event) => setChoices((current) => ({ ...current, [entry.index]: event.target.value }))}>
              <option value="update">{tr("vault.updateExisting")}</option>
              <option value="add">{tr("vault.addAsNew")}</option>
            </select>
            : <span className="vault-transfer-action" />}
        </li>;
      })}
    </ul>
    <div className="vault-transfer-actions">
      <button type="button" onClick={onCancel} disabled={busy}>{tr("common.cancel")}</button>
      <button type="button" className="vault-primary" disabled={busy || !chosen} onClick={() => onCommit(choices)}>{busy ? tr("vault.importing") : tr("vault.importCount", chosen)}</button>
    </div>
  </div>;
}

function ImportCard({ call, settings, onImported }) {
  const [source, setSource] = useState("file");
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState("");
  const [keyFile, setKeyFile] = useState(null);
  const [server, setServer] = useState({ serverUrl: "", email: "", password: "", totpCode: "" });
  const [askTotp, setAskTotp] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const fileInput = useRef(null);
  const keyInput = useRef(null);
  const passwordInput = useRef(null);
  useEffect(() => { if (!settings.serverPull) setSource("file"); }, [settings.serverPull]);

  const reset = () => { setPreview(null); setFile(null); setPassword(""); setKeyFile(null); setServer((current) => ({ ...current, password: "", totpCode: "" })); setAskTotp(false); };
  const pick = (picked) => {
    setError(""); setDone("");
    if (!picked) return;
    if (picked.size > MAX_IMPORT_BYTES) return setError(tr("vault.importTooLarge"));
    setFile(picked);
  };
  const read = async (event) => {
    event.preventDefault();
    setBusy(true); setError(""); setDone("");
    try {
      const body = source === "server"
        ? { source: "bitwarden-server", server }
        : { data: toBase64(await file.arrayBuffer()), password, keyFile: keyFile ? toBase64(await keyFile.arrayBuffer()) : undefined };
      setPreview(await call("/import/preview", { method: "POST", body: JSON.stringify(body) }));
    } catch (failure) {
      setError(failure.message);
      if (failure.body?.code === "totp") setAskTotp(true);
      if (failure.body?.code === "password") passwordInput.current?.focus();
    } finally { setBusy(false); setServer((current) => ({ ...current, totpCode: "" })); }
  };
  const commit = async (choices) => {
    setBusy(true); setError("");
    try {
      const result = await call("/import/commit", { method: "POST", body: JSON.stringify({ importId: preview.importId, choices }) });
      setDone(tr("vault.importDone", { created: result.created, updated: result.updated, skipped: result.skipped }));
      reset();
      onImported?.();
    } catch (failure) { setError(failure.message); if (failure.status === 410) setPreview(null); }
    finally { setBusy(false); }
  };
  const cancel = () => { if (preview) void call("/import/discard", { method: "POST", body: JSON.stringify({ importId: preview.importId }) }).catch(() => {}); reset(); };
  const setField = (key) => (event) => setServer((current) => ({ ...current, [key]: event.target.value }));
  const ready = source === "server" ? server.serverUrl && server.email && server.password : Boolean(file);

  return <section className="vault-transfer-card">
    <header>
      <h3>{tr("vault.importTitle")}</h3>
      <p>{tr("vault.importIntro")}</p>
    </header>
    {preview ? <ImportPreview preview={preview} busy={busy} onCommit={commit} onCancel={cancel} /> : <form className="vault-transfer-form" autoComplete="off" onSubmit={read}>
      {settings.serverPull && <div className="vault-transfer-segment" role="tablist">
        <button type="button" role="tab" aria-selected={source === "file"} className={source === "file" ? "active" : ""} onClick={() => setSource("file")}>{tr("vault.sourceFile")}</button>
        <button type="button" role="tab" aria-selected={source === "server"} className={source === "server" ? "active" : ""} onClick={() => setSource("server")}>{tr("vault.sourceServer")}</button>
      </div>}
      {source === "file" ? <>
        <div className={`vault-transfer-drop ${file ? "picked" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); pick(event.dataTransfer?.files?.[0]); }}>
          <input ref={fileInput} type="file" hidden accept=".json,.csv,.kdbx,.xml,.1pux,.txt" onChange={(event) => { pick(event.target.files?.[0]); event.target.value = ""; }} />
          <span className="vault-transfer-file">{file ? file.name : tr("vault.dropExport")}</span>
          <button type="button" onClick={() => fileInput.current?.click()}>{file ? tr("vault.chooseAnother") : tr("vault.chooseFile")}</button>
        </div>
        <p className="vault-transfer-formats">{tr("vault.supportedFormats")}</p>
        <div className="vault-transfer-fields">
          <label>{tr("vault.filePassword")}<input ref={passwordInput} type="password" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={tr("vault.filePasswordHint")} /></label>
          <label>{tr("vault.keyFile")}
            <span className="vault-transfer-keyfile">
              <input ref={keyInput} type="file" hidden onChange={(event) => { setKeyFile(event.target.files?.[0] || null); event.target.value = ""; }} />
              <span>{keyFile ? keyFile.name : tr("vault.keyFileNone")}</span>
              {keyFile ? <button type="button" onClick={() => setKeyFile(null)}>{tr("common.remove")}</button> : <button type="button" onClick={() => keyInput.current?.click()}>{tr("vault.chooseFile")}</button>}
            </span>
          </label>
        </div>
      </> : <div className="vault-transfer-fields">
        <label>{tr("vault.serverUrl")}<input type="url" inputMode="url" value={server.serverUrl} onChange={setField("serverUrl")} placeholder="https://vault.example.com" autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" /></label>
        <label>{tr("vault.serverEmail")}<input type="email" value={server.email} onChange={setField("email")} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" /></label>
        <label>{tr("vault.serverPassword")}<input type="password" value={server.password} onChange={setField("password")} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" /></label>
        {askTotp && <label>{tr("vault.serverTotp")}<input inputMode="numeric" autoComplete="one-time-code" value={server.totpCode} onChange={setField("totpCode")} autoFocus /></label>}
        <p className="vault-transfer-formats">{tr("vault.serverPullNote")}</p>
      </div>}
      {error && <div className="vault-error">{error}</div>}
      {done && <div className="vault-transfer-done">{done}</div>}
      <div className="vault-transfer-actions">
        <button type="submit" className="vault-primary" disabled={busy || !ready}>{busy ? tr("vault.reading") : source === "server" ? tr("vault.pullPreview") : tr("vault.readFile")}</button>
      </div>
    </form>}
  </section>;
}

function ExportCard({ call }) {
  const [format, setFormat] = useState("bitwarden-encrypted");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [master, setMaster] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const spec = EXPORTS.find((item) => item.id === format);
  const run = async (reauth) => {
    setBusy(true); setError(""); setDone("");
    try {
      const result = await call("/export", { method: "POST", body: JSON.stringify({ format, password: spec.plain ? undefined : password, reauth }) });
      downloadBase64(result.fileName, result.mime, result.data);
      setDone([tr("vault.exportDone", result.entries), result.filesLeftOut ? tr("vault.exportFilesLeftOut", result.filesLeftOut) : "", result.unreadable?.length ? tr("vault.exportUnreadable", result.unreadable.join(", ")) : ""].filter(Boolean).join(" "));
      setPassword(""); setConfirm(""); setMaster("");
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const submit = (event) => {
    event.preventDefault();
    if (!spec.plain && password !== confirm) return setError(tr("vault.twoPasswordsDoNotMatch"));
    void run(spec.plain ? { password: master } : undefined);
  };
  const withPasskey = async () => {
    setBusy(true); setError("");
    try {
      const prepared = await call("/export/passkey-options", { method: "POST", body: "{}" });
      const response = await startAuthentication({ optionsJSON: prepared.options });
      setBusy(false);
      await run({ passkey: { challengeId: prepared.challengeId, response } });
    } catch (failure) { setBusy(false); if (!cancelledByUser(failure)) setError(failure.message); }
  };
  return <section className="vault-transfer-card">
    <header>
      <h3>{tr("vault.exportTitle")}</h3>
      <p>{tr("vault.exportIntro")}</p>
    </header>
    <form className="vault-transfer-form" autoComplete="off" onSubmit={submit}>
      <div className="vault-transfer-formats-list" role="radiogroup" aria-label={tr("vault.exportFormat")}>
        {EXPORTS.map((item) => <label key={item.id} className={`vault-transfer-option ${format === item.id ? "active" : ""} ${item.plain ? "plain" : ""}`}>
          <input type="radio" name="vault-export-format" value={item.id} checked={format === item.id} onChange={() => { setFormat(item.id); setError(""); setDone(""); }} />
          <span><b>{tr(item.label)}</b><small>{tr(item.hint)}</small></span>
        </label>)}
      </div>
      {spec.plain ? <>
        <div className="vault-transfer-warning" role="alert">{tr("vault.plainWarning")}</div>
        <div className="vault-transfer-fields">
          <label>{tr("vault.confirmMasterPassword")}<input type="password" autoComplete="current-password" value={master} onChange={(event) => setMaster(event.target.value)} /></label>
        </div>
      </> : <div className="vault-transfer-fields">
        <label>{tr("vault.exportPassword")}<input type="password" autoComplete="new-password" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <label>{tr("vault.confirmPasswordInfinitive")}<input type="password" autoComplete="new-password" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
      </div>}
      {error && <div className="vault-error">{error}</div>}
      {done && <div className="vault-transfer-done">{done}</div>}
      <div className="vault-transfer-actions">
        {spec.plain && typeof window !== "undefined" && window.PublicKeyCredential && <button type="button" disabled={busy} onClick={withPasskey}>{tr("vault.confirmWithPasskey")}</button>}
        <button type="submit" className={spec.plain ? "vault-danger" : "vault-primary"} disabled={busy || (spec.plain ? !master : password.length < 8)}>{busy ? tr("vault.exporting") : spec.plain ? tr("vault.downloadPlain") : tr("vault.downloadEncrypted")}</button>
      </div>
    </form>
  </section>;
}

function SyncCard({ call, settings, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = async () => {
    setBusy(true); setError("");
    try { onChange(await call("/transfer/settings", { method: "POST", body: JSON.stringify({ serverPull: !settings.serverPull }) })); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return <section className="vault-transfer-card">
    <header>
      <h3>{tr("vault.syncTitle")}</h3>
      <p>{tr("vault.syncIntro")}</p>
    </header>
    <label className="vault-transfer-toggle">
      <input type="checkbox" role="switch" checked={Boolean(settings.serverPull)} disabled={busy} onChange={toggle} />
      <span><b>{tr("vault.serverPullSetting")}</b><small>{tr("vault.serverPullSettingHint")}</small></span>
    </label>
    {error && <div className="vault-error">{error}</div>}
  </section>;
}

export function VaultTransferPanel({ call, projectId, tokens, onImported, onExported }) {
  const [settings, setSettings] = useState({ serverPull: false });
  useEffect(() => { call("/transfer/settings").then(setSettings).catch(() => {}); }, [call]);
  return <div className="vault-transfer">
    <React.Suspense fallback={null}><BitwardenUpdateCard call={call} projectId={projectId} tokens={tokens} onExported={onExported} /></React.Suspense>
    <ImportCard call={call} settings={settings} onImported={onImported} />
    <ExportCard call={call} />
    <SyncCard call={call} settings={settings} onChange={setSettings} />
  </div>;
}
