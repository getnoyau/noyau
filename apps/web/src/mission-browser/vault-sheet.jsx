// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { LockScreen, vaultSessions } from "../vault-view.jsx";

const REVEAL_MS = 30_000;
const ENTRY_NAME = /^[A-Za-z0-9][\w .@:+-]{0,79}$/;

// From a page address to an entry name: signup.instagram.com -> INSTAGRAM.
export function suggestEntryName(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").split(".");
    return (host.length > 1 ? host.at(-2) : host[0]).toUpperCase().replace(/[^A-Z0-9]/g, "_");
  } catch {
    return "";
  }
}

// "Save to vault" while taking over: a password the server generated (never shown unless revealed) or one the
// user types, stored in the project vault. The agent only ever learns the entry name.
export function VaultSheet({ api, browser, session, canGenerate = true, onClose }) {
  const draft = browser.state?.vaultDraft;
  const projectId = session.projectId;
  const vaultBase = projectId ? `/api/projects/${encodeURIComponent(projectId)}/vault` : null;
  const [form, setForm] = useState(() => ({ name: draft?.name || suggestEntryName(browser.state?.url), username: draft?.username || "", email: draft?.email || "", url: draft?.url || browser.state?.url || "", notes: draft?.notes || "", password: "", totp: "", recoveryCodes: "" }));
  const [revealed, setRevealed] = useState(null);
  const [showMore, setShowMore] = useState(false);
  const [vault, setVault] = useState(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const usesDraft = Boolean(draft?.hasPassword) && !form.password;

  const vaultCall = (path, options = {}) => {
    const token = vaultSessions.get(projectId);
    return api(vaultBase + path, { ...options, headers: { ...(options.headers || {}), ...(token ? { "X-Noyau-Vault": token } : {}) } });
  };

  useEffect(() => {
    if (!vaultBase) return;
    vaultCall("/status").then((next) => { if (!next.unlocked) vaultSessions.delete(projectId); setVault(next); }).catch((failure) => setError(failure.message));
  }, [vaultBase]); // eslint-disable-line react-hooks/exhaustive-deps

  // A draft arriving while the sheet is open (the agent ran fill-secret) fills the empty fields.
  useEffect(() => {
    if (!draft) return;
    setForm((current) => ({ ...current, name: current.name || draft.name, username: current.username || draft.username, email: current.email || draft.email, url: current.url || draft.url }));
  }, [draft?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (revealed === null) return undefined;
    const timer = setTimeout(() => setRevealed(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealed]);

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function reveal() {
    if (revealed !== null) return setRevealed(null);
    const result = await browser.draftPassword();
    if (result) setRevealed(result.value);
  }

  // Generated server-side and typed into the field focused in the page; the value stays on the server.
  async function generate() {
    setError("");
    const name = form.name.trim();
    if (!ENTRY_NAME.test(name)) return setError(tr("missionBrowser.vaultNameRule"));
    const result = await browser.fillSecret({ name, username: form.username, email: form.email, url: form.url, notes: form.notes, generate: true });
    if (result) {
      setForm((current) => ({ ...current, password: "" }));
      setRevealed(null);
      setStatus(tr("missionBrowser.passwordGenerated"));
    }
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    setStatus("");
    const name = form.name.trim();
    if (!ENTRY_NAME.test(name)) return setError(tr("missionBrowser.vaultNameRule"));
    setIsBusy(true);
    try {
      const saved = await browser.saveToVault({ ...form, name, useGenerated: true }, vaultSessions.get(projectId));
      setStatus(tr("missionBrowser.savedToVault", saved.entry));
      setForm((current) => ({ ...current, password: "", totp: "", recoveryCodes: "" }));
      setRevealed(null);
      onClose?.(saved);
    } catch (failure) {
      if (failure.status === 423) {
        vaultSessions.delete(projectId);
        setVault((current) => ({ ...current, unlocked: false }));
      }
      setError(failure.message);
    } finally {
      setIsBusy(false);
    }
  }

  async function discard() {
    if (draft) await browser.discardDraft();
    onClose?.(null);
  }

  const head = (
    <div className="mission-browser-sheet-head">
      <AppIcon name="lock" size={16} />
      <strong>{tr("missionBrowser.saveToVault")}</strong>
      <button type="button" className="mission-browser-icon" onClick={() => onClose?.(null)} aria-label={tr("common.close")}><AppIcon name="close" size={14} /></button>
    </div>
  );
  if (!vaultBase) return <div className="mission-browser-sheet" role="dialog" aria-label={tr("missionBrowser.saveToVault")}>{head}<p className="mission-browser-muted">{tr("missionBrowser.vaultNeedsProject")}</p></div>;
  if (!vault) return <div className="mission-browser-sheet" role="dialog" aria-label={tr("missionBrowser.saveToVault")}>{head}{error ? <p className="mission-browser-error" role="alert">{error}</p> : <p className="mission-browser-muted">{tr("common.loading")}</p>}</div>;
  if (!vault.unlocked) {
    return (
      <div className="mission-browser-sheet" role="dialog" aria-label={tr("missionBrowser.saveToVault")}>
        {head}
        <LockScreen initialized={vault.initialized} projectName={session.projectName || ""} call={vaultCall} onOpen={(reply) => { vaultSessions.set(projectId, reply.token); setVault({ ...vault, initialized: true, unlocked: true }); }} />
      </div>
    );
  }
  return (
    <form className="mission-browser-sheet" role="dialog" aria-label={tr("missionBrowser.saveToVault")} onSubmit={save} data-testid="mission-browser-vault-sheet">
      {head}
      <p className="mission-browser-muted">{tr("missionBrowser.vaultPrivacy")}</p>
      <label className="mission-browser-field"><span>{tr("missionBrowser.vaultEntryName")}</span><input value={form.name} onChange={set("name")} placeholder="INSTAGRAM_NOYAU" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required /></label>
      <div className="mission-browser-field-pair">
        <label className="mission-browser-field"><span>{tr("missionBrowser.vaultUsername")}</span><input value={form.username} onChange={set("username")} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>
        <label className="mission-browser-field"><span>{tr("missionBrowser.vaultEmail")}</span><input type="email" value={form.email} onChange={set("email")} autoComplete="off" autoCapitalize="off" spellCheck={false} /></label>
      </div>
      <label className="mission-browser-field">
        <span>{tr("missionBrowser.vaultPassword")}</span>
        <span className="mission-browser-row">
          {usesDraft
            ? <input readOnly value={revealed ?? "••••••••••••••••"} aria-label={tr("missionBrowser.vaultPassword")} data-testid="mission-browser-vault-generated" className="mission-browser-secret" />
            : <input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" placeholder={tr("missionBrowser.typeOrGenerate")} aria-label={tr("missionBrowser.vaultPassword")} />}
          {usesDraft && <button type="button" className="mission-browser-icon" onClick={reveal} aria-label={revealed === null ? tr("missionBrowser.reveal") : tr("missionBrowser.hide")} title={revealed === null ? tr("missionBrowser.reveal") : tr("missionBrowser.hide")}><AppIcon name="eye" size={16} /></button>}
          <button type="button" className="ny-btn" onClick={generate} disabled={!canGenerate} title={tr(canGenerate ? "missionBrowser.generateHint" : "missionBrowser.takeOverToGenerate")}><AppIcon name="sparkle" size={14} /><span>{tr("missionBrowser.generate")}</span></button>
        </span>
      </label>
      <label className="mission-browser-field"><span>{tr("missionBrowser.vaultUrl")}</span><input value={form.url} onChange={set("url")} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>
      {showMore ? (
        <>
          <label className="mission-browser-field"><span>{tr("missionBrowser.vaultTotp")}</span><input value={form.totp} onChange={set("totp")} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>
          <label className="mission-browser-field"><span>{tr("missionBrowser.vaultRecoveryCodes")}</span><textarea rows={3} value={form.recoveryCodes} onChange={set("recoveryCodes")} spellCheck={false} /></label>
          <label className="mission-browser-field"><span>{tr("missionBrowser.vaultNotes")}</span><textarea rows={2} value={form.notes} onChange={set("notes")} /></label>
        </>
      ) : <button type="button" className="mission-browser-link" onClick={() => setShowMore(true)}>{tr("missionBrowser.vaultMoreFields")}</button>}
      {error && <p className="mission-browser-error" role="alert">{error}</p>}
      {status && <p className="mission-browser-muted" role="status">{status}</p>}
      <div className="mission-browser-row mission-browser-sheet-actions">
        <button type="button" className="ny-btn" onClick={discard}>{draft ? tr("missionBrowser.discard") : tr("common.cancel")}</button>
        <button type="submit" className="ny-btn ny-btn--primary" disabled={isBusy}>{isBusy ? tr("common.saving") : tr("missionBrowser.saveToVault")}</button>
      </div>
    </form>
  );
}
