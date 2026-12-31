// SPDX-License-Identifier: AGPL-3.0-only
// "Update my Bitwarden": one encrypted file for every project, then the three steps to import it.
import React, { useCallback, useEffect, useState } from "react";
import { tr, trCount } from "./i18n.js";
import { Segmented } from "./ui/segmented.jsx";
import { Switch } from "./ui/switch.jsx";
import { downloadBase64 } from "./vault-bytes.js";

export function BitwardenUpdateCard({ call, projectId, tokens, onExported }) {
  const [isAll, setIsAll] = useState(true);
  const [mode, setMode] = useState("new");
  const [plan, setPlan] = useState(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(0);
  const body = useCallback((more) => JSON.stringify({ tokens: isAll ? Object.fromEntries(tokens) : { [projectId]: tokens.get(projectId) }, mode, ...more }), [isAll, mode, projectId, tokens]);
  const read = useCallback(() => call("/backup/plan", { method: "POST", body: body() }).then(setPlan, (failure) => setError(failure.message)), [call, body]);
  useEffect(() => { read(); }, [read]);

  const submit = async (event) => {
    event.preventDefault();
    if (password !== confirm) return setError(tr("vault.twoPasswordsDoNotMatch"));
    setBusy(true); setError(""); setDone(0);
    try {
      const result = await call("/backup/export", { method: "POST", body: body({ password }) });
      downloadBase64(result.fileName, result.mime, result.data);
      // Only now: an export that never reached the browser is not one.
      await call("/backup/done", { method: "POST", body: JSON.stringify({ exportId: result.exportId }) });
      setDone(result.entries); setPassword(""); setConfirm("");
      await read();
      onExported?.();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };

  // Vaults outside the choice are not "locked": they were not asked for.
  const locked = isAll ? plan?.locked || [] : [];
  const projects = plan?.projects || [];
  const doubled = projects.filter((project) => project.doubled.length);
  const files = projects.flatMap((project) => project.files.map((file) => `${project.name} · ${file}`));
  const unreadable = projects.flatMap((project) => project.unreadable);
  return <section className="vault-transfer-card" data-testid="vault-bitwarden-update">
    <header>
      <h3>{tr("vault.updateBitwarden")}</h3>
      <p>{tr("vault.updateBitwardenIntro")}</p>
    </header>
    <form className="vault-transfer-form" autoComplete="off" onSubmit={submit}>
      <div className="vault-choice"><span>{tr("vault.allProjects")}</span><Switch checked={isAll} onChange={setIsAll} label={tr("vault.allProjects")} /></div>
      <Segmented label={tr("vault.whatToExport")} value={mode} onChange={(value) => { setMode(value); setDone(0); }} options={[{ value: "new", label: tr("vault.onlyNew") }, { value: "all", label: tr("vault.everything") }]} />
      {plan && <ul className="vault-backup-list">
        {projects.map((project) => <li key={project.name}><b>{`Noyau/${project.name}`}</b><span>{trCount(project.count, "vault.key", "vault.keys")}</span></li>)}
        {!plan.total && <li>{tr("vault.nothingNew")}</li>}
      </ul>}
      {locked.length > 0 && <div className="vault-transfer-warning">{tr("vault.backupLocked", locked.join(", "))}</div>}
      {doubled.length > 0 && <div className="vault-transfer-warning" role="alert">
        {tr("vault.backupDoubled")}
        <p className="vault-backup-names">{doubled.map((project) => `${project.name}: ${project.doubled.join(", ")}`).join(" · ")}</p>
      </div>}
      {files.length > 0 && <div className="vault-transfer-warning">{tr("vault.backupFiles")}<p className="vault-backup-names">{files.join(" · ")}</p></div>}
      {unreadable.length > 0 && <div className="vault-transfer-warning">{tr("vault.exportUnreadable", unreadable.join(", "))}</div>}
      <div className="vault-transfer-fields">
        <label>{tr("vault.exportPassword")}<input type="password" autoComplete="new-password" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <label>{tr("vault.confirmPasswordInfinitive")}<input type="password" autoComplete="new-password" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
      </div>
      {error && <div className="vault-error">{error}</div>}
      {done > 0 && <div className="vault-transfer-done" role="status">{tr("vault.exportDone", done)}</div>}
      <ol className="vault-backup-steps">
        <li>{tr("vault.importStepOpen")}</li>
        <li>{tr("vault.importStepFile")}</li>
        <li>{tr("vault.importStepPassword")}</li>
      </ol>
      <div className="vault-transfer-actions">
        <button type="submit" className="vault-primary" disabled={busy || !plan?.total || password.length < 8}>{busy ? tr("vault.exporting") : tr("vault.downloadEncrypted")}</button>
      </div>
    </form>
  </section>;
}
