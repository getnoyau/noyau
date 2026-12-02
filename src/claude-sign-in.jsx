// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./claude-sign-in.css";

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
  const intro = setup.personal
    ? tr("Tes agents tournent dans ton espace isolé : ils n'utilisent pas les comptes Claude de l'administrateur. Connecte une fois ton propre compte Claude, il servira à tous tes agents Claude.")
    : tr("Ce compte Claude n'est pas connecté sur le serveur. Connecte-le pour que l'agent démarre ; Noyau ne se connecte jamais à ta place.");
  return <section className="claude-sign-in" role="status" aria-label={tr("Connexion Claude")}>
    <span className="claude-sign-in-icon"><AppIcon name="lock" size={18}/></span>
    <div className="claude-sign-in-body">
      <strong>{setup.personal ? tr("Connecte ton propre compte Claude") : tr("Connexion Claude requise")}</strong>
      <p>{intro}</p>
      {setup.step === "login" ? <>
        <p className="claude-sign-in-hint">{tr("Abonnement Claude (Pro, Max, Team) : Noyau prépare la connexion et t'affiche le lien. Clé de console ou autre fournisseur : choisis-le dans le terminal.")}</p>
        <div className="claude-sign-in-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => send("subscription")}>{tr("Connecter mon compte Claude")}</button>
          <button type="button" className="ghost" onClick={onTerminal}>{tr("Ouvrir le terminal")}</button>
        </div>
      </> : <>
        <ol className="claude-sign-in-steps">
          <li>{tr("Ouvre la page de connexion Claude et autorise l'accès.")}</li>
          <li>{tr("Copie le code affiché par Claude et colle-le ici.")}</li>
        </ol>
        <form className="claude-sign-in-actions" onSubmit={(event) => { event.preventDefault(); if (code.trim()) send("code"); }}>
          {setup.url && <a className="claude-sign-in-link" href={setup.url} target="_blank" rel="noopener noreferrer">{tr("Ouvrir la page de connexion")}</a>}
          <input aria-label={tr("Code de connexion Claude")} placeholder={tr("Code de connexion")} autoComplete="off" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)}/>
          <button className="primary" disabled={busy || !code.trim()}>{tr("Valider")}</button>
        </form>
        {!setup.url && <p className="claude-sign-in-hint">{tr("Le lien est affiché dans le terminal de l'agent.")} <button type="button" className="claude-sign-in-inline" onClick={onTerminal}>{tr("Ouvrir le terminal")}</button></p>}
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
      <strong>{tr("Ton compte Claude")}</strong>
      <p>{state.connected
        ? tr("Connecté : tes agents Claude utilisent ton propre compte, enregistré dans ton espace isolé.")
        : tr("Tes agents Claude tournent dans ton espace isolé et ne voient pas les comptes de l'administrateur. Connecte ton propre compte Claude une fois : il servira à tous tes agents Claude.")}</p>
      {!state.connected && <small>{agent ? tr("La connexion se fait dans le fil de « {0} » : lien à ouvrir, puis code à coller.", agent.name) : tr("Lance un agent Claude : la connexion s'affiche dans son fil, lien à ouvrir puis code à coller.")}</small>}
    </div>
    {!state.connected && <button type="button" className="primary" onClick={open}>{tr("Connecter mon compte Claude")}</button>}
  </article>;
}
