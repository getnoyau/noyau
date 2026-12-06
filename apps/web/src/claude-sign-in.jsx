// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./claude-sign-in.css";
import { InfoTip } from "./info-tip.jsx";

// Connexion Claude affichée dans le fil à la place de l'écran brut du terminal (choix du mode, puis code à coller).
export function ClaudeSignInCard({ api, session, setup, onTerminal, onSent }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setError(""); }, [setup.step]);
  async function send(action) {
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-sign-in`, { method: "POST", body: JSON.stringify({ action, code }) });
      if (action === "code") setCode("");
      onSent?.();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  const isExpired = setup.step === "expired";
  const title = isExpired
    ? tr("claude.sessionExpiredTitle")
    : (setup.personal ? tr("claude.connectOwnClaudeAccount") : tr("claude.claudeSignRequired"));
  const intro = isExpired
    ? tr("claude.sessionExpiredHint")
    : (setup.personal ? tr("claude.agentsRunIsolatedSpaceThey") : tr("claude.claudeAccountIsntSignedServer"));
  return <section className={`claude-sign-in${isExpired ? " claude-sign-in-warning" : ""}`} role="status" aria-label={tr("claude.claudeSign")}>
    <span className="claude-sign-in-icon"><AppIcon name="lock" size={18}/></span>
    <div className="claude-sign-in-body">
      <strong>{title}</strong>
      <p>{intro}</p>
      {isExpired ? (
        <div className="claude-sign-in-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => send("switch")}>{tr("claude.switchActiveAccount")}</button>
          <button type="button" className="ghost" disabled={busy} onClick={() => send("relaunch")}>{tr("claude.relaunchSession")}</button>
          <button type="button" className="ghost" onClick={onTerminal}>{tr("common.openTerminal")}</button>
        </div>
      ) : setup.step === "login" ? <>
        <p className="claude-sign-in-hint">{tr("claude.claudeSubscriptionProMaxTeam")}</p>
        <div className="claude-sign-in-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => send("subscription")}>{tr("claude.connectMyClaudeAccount")}</button>
          <button type="button" className="ghost" onClick={onTerminal}>{tr("common.openTerminal")}</button>
        </div>
      </> : <>
        <ol className="claude-sign-in-steps">
          <li>{tr("claude.openClaudeSignPageAllow")}</li>
          <li>{tr("claude.copyCodeClaudeShowsPaste")}</li>
        </ol>
        <form className="claude-sign-in-actions" onSubmit={(event) => { event.preventDefault(); if (code.trim()) send("code"); }}>
          {setup.url && <a className="claude-sign-in-link" href={setup.url} target="_blank" rel="noopener noreferrer">{tr("common.openSignPage")}</a>}
          <input aria-label={tr("claude.claudeSignCode")} placeholder={tr("common.signCode")} autoComplete="off" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)}/>
          <button className="primary" disabled={busy || !code.trim()}>{tr("common.approve")}</button>
        </form>
        {!setup.url && <p className="claude-sign-in-hint">{tr("claude.linkShownAgentsTerminal")} <button type="button" className="claude-sign-in-inline" onClick={onTerminal}>{tr("common.openTerminal")}</button></p>}
      </>}
      {error && <p className="claude-sign-in-error" role="alert">{error}</p>}
    </div>
  </section>;
}

// Google sign-in of Antigravity shown in the thread: link, code field, and a retry after a failed exchange.
export function AntigravitySignInCard({ api, session, setup, onTerminal, onSent }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setError(""); }, [setup.step]);
  async function send(action) {
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/claude-sign-in`, { method: "POST", body: JSON.stringify({ action, code }) });
      if (action === "code") setCode("");
      onSent?.();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <section className="claude-sign-in" role="status" aria-label={tr("antigravity.signInRequired")}>
    <span className="claude-sign-in-icon"><AppIcon name="lock" size={18}/></span>
    <div className="claude-sign-in-body">
      <strong>{tr("antigravity.signInRequired")}</strong>
      <p>{tr("antigravity.signInIntro")}</p>
      {setup.step === "login" ? <div className="claude-sign-in-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => send("google")}>{tr("antigravity.signInWithGoogle")}</button>
        <button type="button" className="ghost" onClick={onTerminal}>{tr("common.openTerminal")}</button>
      </div> : setup.step === "error" ? <>
        <p className="claude-sign-in-error">{tr("antigravity.signInFailed")} {setup.error}</p>
        <div className="claude-sign-in-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => send("back")}>{tr("antigravity.tryAgain")}</button>
          <button type="button" className="ghost" onClick={onTerminal}>{tr("common.openTerminal")}</button>
        </div>
      </> : <>
        <ol className="claude-sign-in-steps">
          <li>{tr("antigravity.openGooglePage")}</li>
          <li>{tr("antigravity.pasteCode")}</li>
        </ol>
        <form className="claude-sign-in-actions" onSubmit={(event) => { event.preventDefault(); if (code.trim()) send("code"); }}>
          {setup.url && <a className="claude-sign-in-link" href={setup.url} target="_blank" rel="noopener noreferrer">{tr("common.openSignPage")}</a>}
          <input aria-label={tr("antigravity.signCodeLabel")} placeholder={tr("common.signCode")} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)}/>
          <button className="primary" disabled={busy || !code.trim()}>{tr("common.approve")}</button>
        </form>
        {!setup.url && <p className="claude-sign-in-hint">{tr("claude.linkShownAgentsTerminal")} <button type="button" className="claude-sign-in-inline" onClick={onTerminal}>{tr("common.openTerminal")}</button></p>}
      </>}
      {error && <p className="claude-sign-in-error" role="alert">{error}</p>}
    </div>
  </section>;
}

// Réglages > Comptes et moteurs, côté membre : état de son propre compte Claude et accès direct à la connexion.
export function MemberClaudeAccount({ api }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api("/api/claude-accounts/mine").then((result) => { if (alive) setState(result); }).catch(() => { if (alive) setState({ sandboxed: false }); });
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; document.removeEventListener("visibilitychange", onVisible); };
  }, [api]);
  if (!state?.sandboxed) return null;
  const agent = state.agents?.[0];
  const open = () => agent
    ? window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { view: "dashboard", session: agent.id } }))
    : window.dispatchEvent(new CustomEvent("noyau:guide-action", { detail: "agent" }));
  return <article className="setting-select-row module-settings engine-settings member-claude-account">
    <span className="setting-symbol"><AppIcon name="lock"/></span>
    <div>
      <strong>{tr("claude.claudeAccount")}<InfoTip>
        <p>{tr("claude.claudeAgentsRunIsolatedSpace")}</p>
        {!state.connected && <p>{agent ? tr("claude.signHappensThreadOpenLink", agent.name) : tr("claude.startClaudeAgentSignAppears")}</p>}
      </InfoTip></strong>
      <p>{state.connected ? tr("claude.connectedUsedAllClaudeAgents") : tr("claude.connectOnceAllClaudeAgents")}</p>
    </div>
    {!state.connected && <button type="button" className="primary" onClick={open}>{tr("claude.connectMyClaudeAccount")}</button>}
  </article>;
}
