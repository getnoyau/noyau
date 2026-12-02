// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import { tr, LOCALE } from "./i18n.js";

const SCOPES = [
  { id: "read", label: "Lecture", help: "Lire les fils, tâches, projets et l'usage. Ne lance rien." },
  { id: "agents", label: "Agents supervisés", help: "Lancer et piloter des fils qui demandent l'autorisation avant d'agir, gérer les tâches." },
  { id: "full", label: "Complet", help: "Piloter aussi les fils autonomes et mettre la machine en veille. Jamais d'accès au terminal, au coffre ni aux finances." },
];
const LIFETIMES = [[30, "30 jours"], [90, "90 jours"], [365, "1 an"], [0, "Sans expiration"]];
const scopeLabel = (id) => tr(SCOPES.find((scope) => scope.id === id)?.label || id);
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");

// Commandes de branchement : avec le jeton tant qu'il est affiché, sinon avec une variable à remplir.
export function setupSnippets(origin, token) {
  const url = `${origin}/api/mcp`;
  const secret = token || "$NOYAU_TOKEN";
  return [
    { id: "claude", label: "Claude Code", language: "bash", text: `claude mcp add --transport http noyau ${url} --header "Authorization: Bearer ${secret}"` },
    { id: "codex", label: "Codex (~/.codex/config.toml)", language: "toml", text: `[mcp_servers.noyau]\nurl = "${url}"\nbearer_token_env_var = "NOYAU_TOKEN"` },
    { id: "json", label: tr("Autre client MCP (JSON)"), language: "json", text: JSON.stringify({ mcpServers: { noyau: { type: "http", url, headers: { Authorization: `Bearer ${secret}` } } } }, null, 2) },
    { id: "cli", label: tr("CLI noyau thread"), language: "bash", text: `export NOYAU_URL=${origin}\nexport NOYAU_TOKEN=${secret}\nnoyau thread start Projet "Résume les changements du jour" --wait` },
  ];
}

function CopyButton({ text, label = "Copier" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nya-ghost" onClick={copy}>{done ? tr("Copié") : tr(label)}</button>;
}

function Snippets({ origin, token }) {
  const snippets = setupSnippets(origin, token);
  const [active, setActive] = useState(snippets[0].id);
  const current = snippets.find((snippet) => snippet.id === active) || snippets[0];
  return (
    <div className="nya-snippets">
      <div className="nya-tabs" role="tablist" aria-label={tr("Branchement")}>
        {snippets.map((snippet) => <button key={snippet.id} type="button" role="tab" aria-selected={snippet.id === active} className={snippet.id === active ? "active" : ""} onClick={() => setActive(snippet.id)}>{snippet.label}</button>)}
      </div>
      <div className="nya-code"><pre>{current.text}</pre><CopyButton text={current.text} /></div>
    </div>
  );
}

export default function ApiAccessSettings({ api }) {
  const [tokens, setTokens] = useState([]);
  const [form, setForm] = useState(null);
  const [created, setCreated] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const load = useCallback(async () => {
    try { setTokens((await api("/api/auth/api-tokens")).tokens || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const token = await api("/api/auth/api-tokens", { method: "POST", body: JSON.stringify({ name: form.name, scope: form.scope, days: Number(form.days) }) });
      setCreated(token); setForm(null); await load();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  async function revoke(id) {
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    try { await api(`/api/auth/api-tokens/${encodeURIComponent(id)}`, { method: "DELETE" }); if (created?.id === id) setCreated(null); await load(); } catch (failure) { setError(failure.message); }
  }

  return (
    <section className="panel nya">
      <header className="nya-head">
        <div>
          <strong>{tr("Accès API et MCP")}</strong>
          <small>{tr("Un jeton par client extérieur (Claude Code, Codex, script, CI). Il agit comme ce profil, dans la portée choisie, et n'est affiché qu'une fois.")}</small>
        </div>
        {!form && <button type="button" className="nya-primary" onClick={() => { setForm({ name: "", scope: "agents", days: 90 }); setCreated(null); }}>{tr("Nouveau jeton")}</button>}
      </header>
      {error && <p className="nya-error" role="alert">{error}</p>}

      {form && (
        <form className="nya-form" onSubmit={submit}>
          <label className="nya-field">{tr("Client")}<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={tr("Claude Code du portable")} maxLength={80} required autoFocus /></label>
          <fieldset className="nya-scopes">
            <legend>{tr("Portée")}</legend>
            {SCOPES.map((scope) => (
              <label key={scope.id} className={form.scope === scope.id ? "active" : ""}>
                <input type="radio" name="scope" value={scope.id} checked={form.scope === scope.id} onChange={() => setForm({ ...form, scope: scope.id })} />
                <span><b>{tr(scope.label)}</b><small>{tr(scope.help)}</small></span>
              </label>
            ))}
          </fieldset>
          <label className="nya-field nya-narrow">{tr("Validité")}
            <select value={form.days} onChange={(event) => setForm({ ...form, days: Number(event.target.value) })}>
              {LIFETIMES.map(([days, label]) => <option key={days} value={days}>{tr(label)}</option>)}
            </select>
          </label>
          <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setForm(null)}>{tr("Annuler")}</button><button className="nya-primary" disabled={busy}>{tr("Créer le jeton")}</button></div>
        </form>
      )}

      {created && (
        <div className="nya-reveal" role="status">
          <p><b>{tr("Jeton « {0} » créé.", created.name)}</b> {tr("Copiez-le maintenant : Noyau n'en garde qu'une empreinte et ne pourra plus l'afficher.")}</p>
          <div className="nya-code nya-secret"><code>{created.token}</code><CopyButton text={created.token} label="Copier le jeton" /></div>
          <Snippets origin={origin} token={created.token} />
          <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setCreated(null)}>{tr("J'ai copié le jeton")}</button></div>
        </div>
      )}

      <div className="nya-list">
        {tokens.length === 0 && <p className="nya-empty">{tr("Aucun jeton. Les clients extérieurs n'ont aucun accès.")}</p>}
        {tokens.map((token) => (
          <article key={token.id} className={`nya-token${token.expired ? " expired" : ""}`}>
            <div className="nya-token-main">
              <strong>{token.name} <span className={`nya-pill ${token.scope}`}>{scopeLabel(token.scope)}</span></strong>
              <small>
                {tr("Créé le {0}", day(token.createdAt))}
                {" · "}{token.expired ? tr("Expiré le {0}", day(token.expiresAt)) : token.expiresAt ? tr("Expire le {0}", day(token.expiresAt)) : tr("Sans expiration")}
                {" · "}{token.lastUsedAt ? tr("Utilisé le {0}", day(token.lastUsedAt)) : tr("Jamais utilisé")}
              </small>
            </div>
            <button type="button" className={confirming === token.id ? "nya-danger confirm" : "nya-danger"} onClick={() => revoke(token.id)} onBlur={() => setConfirming(null)}>
              {confirming === token.id ? tr("Confirmer la révocation") : tr("Révoquer")}
            </button>
          </article>
        ))}
      </div>

      {!created && tokens.length > 0 && (
        <details className="nya-howto">
          <summary>{tr("Brancher un client")}</summary>
          <Snippets origin={origin} token={null} />
        </details>
      )}
    </section>
  );
}
