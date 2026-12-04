// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr } from "./i18n.js";
import { exportFilename, saveJsonExport } from "./account-export-file.js";

// Exporter ses données (RGPD) : un fichier JSON de ce que le compte peut lire, sans aucun secret.
export function ExportAccount({ api, demo = false, save = saveJsonExport }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  async function run() {
    setBusy(true); setNotice(null);
    try {
      const data = demo ? { format: "noyau-account-export", version: 1, demo: true, exportedAt: new Date().toISOString() } : await api("/api/auth/account/export");
      await save(data, exportFilename("noyau-export"));
      setNotice({ tone: "success", text: tr("common.exportReady") });
    } catch (failure) { if (failure?.name !== "AbortError") setNotice({ tone: "error", text: failure.message }); }
    finally { setBusy(false); }
  }
  return <article className="nyexp-row">
    <span className="setting-symbol" aria-hidden="true">⇩</span>
    <div><strong>{tr("common.exportMyData")}</strong><small>{notice ? <span className={notice.tone === "error" ? "form-error" : "form-success"} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</span> : tr("delete.profileSignedDevicesProjectsAgents")}</small></div>
    <button type="button" className="ghost" onClick={run} disabled={busy}>{busy ? tr("delete.exporting") : tr("delete.export")}</button>
  </article>;
}

// Supprimer son compte depuis l'app (App Store 5.1.1(v)) : mot de passe redemandé ; le compte principal reste au propriétaire du serveur.
export function DeleteAccount({ api, profile, demo = false, onDeleted }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = profile?.primary && !demo;
  async function submit(event) {
    event.preventDefault();
    if (!demo && !password) { setError(tr("common.passwordRequired")); return; }
    setBusy(true); setError("");
    try {
      await api("/api/auth/account", { method: "DELETE", body: JSON.stringify({ password }) });
      onDeleted?.();
    } catch (failure) { setError(failure.message); setBusy(false); }
  }
  return <>
    <article className={open ? "nydel-head open" : "nydel-head"}>
      <span className="setting-symbol" aria-hidden="true">⌫</span>
      <div><strong>{tr("delete.deleteMyAccount")}</strong><small>{locked ? tr("delete.ownServerAccountManagesOthers") : tr("delete.signsOutAllSessionsRemoves")}</small></div>
      {!locked && !open && <button type="button" className="ghost danger danger-action" onClick={() => setOpen(true)}>{tr("delete.delete")}</button>}
    </article>
    {open && <article className="nydel-row"><form className="nydel-confirm" onSubmit={submit}>
      {!demo && <label htmlFor="delete-account-password">{tr("common.password")}</label>}
      {!demo && <input id="delete-account-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus />}
      {demo && <p>{tr("delete.demoNoRealDataDeleted")}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <span className="nydel-actions">
        <button type="button" className="ghost" onClick={() => { setOpen(false); setPassword(""); setError(""); }} disabled={busy}>{tr("common.cancel")}</button>
        <button type="submit" className="danger-action" disabled={busy}>{busy ? tr("common.deleting") : tr("common.deletePermanently")}</button>
      </span>
    </form></article>}
  </>;
}
