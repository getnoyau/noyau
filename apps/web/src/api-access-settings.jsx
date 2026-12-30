// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import { tr, LOCALE, trKey } from "./i18n.js";
import { CopyButton } from "./ui/copy-button.jsx";
import { Button } from "./ui/button.jsx";
import { SectionActions } from "./shell/section-actions.jsx";
import { useIdentityPrompt } from "./identity-prompt.jsx";
import { cancelledByUser } from "./passkeys/passkey-client.js";

const SCOPES = [
  { id: "read", label: trKey("share.read"), help: trKey("misc.readThreadsTodosProjectsUsage") },
  { id: "agents", label: trKey("misc.supervisedAgents"), help: trKey("misc.startDriveThreadsAskBefore") },
  { id: "full", label: "api.fullComplete", help: trKey("misc.alsoDriveAutonomousThreadsPut") },
];
const LIFETIMES = [[30, trKey("api.30Days")], [90, trKey("misc.90Days")], [365, trKey("misc.1Year")], [0, trKey("common.noExpiry")]];
const scopeLabel = (id) => tr(SCOPES.find((scope) => scope.id === id)?.label || id);
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");

// Hookup commands: with the token while it is shown, otherwise with a variable to fill in.
export function setupSnippets(origin, token) {
  const url = `${origin}/api/mcp`;
  const secret = token || "$NOYAU_TOKEN";
  return [
    { id: "claude", label: "Claude Code", language: "bash", text: `claude mcp add --transport http noyau ${url} --header "Authorization: Bearer ${secret}"` },
    { id: "codex", label: "Codex (~/.codex/config.toml)", language: "toml", text: `[mcp_servers.noyau]\nurl = "${url}"\nbearer_token_env_var = "NOYAU_TOKEN"` },
    { id: "json", label: tr("api.otherMcpClientJson"), language: "json", text: JSON.stringify({ mcpServers: { noyau: { type: "http", url, headers: { Authorization: `Bearer ${secret}` } } } }, null, 2) },
    { id: "cli", label: tr("api.noyauThreadCli"), language: "bash", text: `export NOYAU_URL=${origin}\nexport NOYAU_TOKEN=${secret}\nnoyau thread start Projet "Résume les changements du jour" --wait` },
  ];
}

function Snippets({ origin, token }) {
  const snippets = setupSnippets(origin, token);
  const [active, setActive] = useState(snippets[0].id);
  const current = snippets.find((snippet) => snippet.id === active) || snippets[0];
  return (
    <div className="nya-snippets">
      <div className="nya-tabs" role="tablist" aria-label={tr("api.setup")}>
        {snippets.map((snippet) => <button key={snippet.id} type="button" role="tab" aria-selected={snippet.id === active} className={snippet.id === active ? "active" : ""} onClick={() => setActive(snippet.id)}>{snippet.label}</button>)}
      </div>
      <div className="nya-code"><pre>{current.text}</pre><CopyButton value={current.text} /></div>
    </div>
  );
}

export default function ApiAccessSettings({ api }) {
  const [tokens, setTokens] = useState([]);
  const [confirmed, identityDialog] = useIdentityPrompt(api);
  const [confirm, setConfirm] = useState({ password: true, passkeys: 0 });
  const [form, setForm] = useState(null);
  const [created, setCreated] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const load = useCallback(async () => {
    try {
      const answer = await api("/api/auth/api-tokens");
      setTokens((answer.tokens || []).filter((token) => token.scope !== "extension"));
      if (answer.confirm) setConfirm(answer.confirm);
      setError("");
    } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  async function create(proof) {
    setBusy(true); setError("");
    try {
      const token = await api("/api/auth/api-tokens", { method: "POST", body: JSON.stringify({ name: form.name, scope: form.scope, days: Number(form.days), ...proof }) });
      setCreated(token); setForm(null); await load();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  async function createWithPasskey(event) {
    if (!event.currentTarget.form.reportValidity()) return;
    setBusy(true); setError("");
    try {
      const prepared = await api("/api/auth/api-tokens/confirm/options", { method: "POST", body: "{}" });
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const response = await startAuthentication({ optionsJSON: prepared.options });
      await create({ passkey: { challengeId: prepared.challengeId, response } });
    } catch (failure) { if (!cancelledByUser(failure)) setError(failure.message); setBusy(false); }
  }
  async function revoke(id) {
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    try { if (!await confirmed((proof) => api(`/api/auth/api-tokens/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify(proof) }))) return; if (created?.id === id) setCreated(null); await load(); } catch (failure) { setError(failure.message); }
  }

  return (
    <section className="panel nya">
      {identityDialog}
      {!form && <SectionActions><Button variant="primary" onClick={() => { setForm({ name: "", scope: "agents", days: 90, password: "" }); setCreated(null); }}>{tr("api.newToken")}</Button></SectionActions>}
      {error && <p className="nya-error" role="alert">{error}</p>}

      {form && (
        <form className="nya-form" onSubmit={(event) => { event.preventDefault(); if (form.password) void create({ password: form.password }); }}>
          <label className="nya-field">{tr("api.client")}<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={tr("api.laptopClaudeCode")} maxLength={80} required autoFocus /></label>
          <fieldset className="nya-scopes">
            <legend>{tr("common.scope")}</legend>
            {SCOPES.map((scope) => (
              <label key={scope.id} className={form.scope === scope.id ? "active" : ""}>
                <input type="radio" name="scope" value={scope.id} checked={form.scope === scope.id} onChange={() => setForm({ ...form, scope: scope.id })} />
                <span><b>{tr(scope.label)}</b><small>{tr(scope.help)}</small></span>
              </label>
            ))}
          </fieldset>
          <label className="nya-field nya-narrow">{tr("common.valid")}
            <select value={form.days} onChange={(event) => setForm({ ...form, days: Number(event.target.value) })}>
              {LIFETIMES.map(([days, label]) => <option key={days} value={days}>{tr(label)}</option>)}
            </select>
          </label>
          {confirm.password && <label className="nya-field nya-password">{tr("admin.confirmPassword")}<input type="password" autoComplete="current-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>}
          <p className="nya-note">{confirm.password || confirm.passkeys > 0 ? tr("api.tokenOutlivesSession") : tr("admin.accountHasNeitherPasswordNor")}</p>
          <div className="nya-actions">
            <Button onClick={() => setForm(null)}>{tr("common.cancel")}</Button>
            {confirm.passkeys > 0 && <Button variant={confirm.password ? "secondary" : "primary"} disabled={busy} onClick={createWithPasskey}>{tr("admin.confirmPasskey")}</Button>}
            {confirm.password && <Button type="submit" variant="primary" disabled={busy || !form.password}>{tr("api.createToken")}</Button>}
          </div>
        </form>
      )}

      {created && (
        <div className="nya-reveal" role="status">
          <p><b>{tr("api.tokenCreated", created.name)}</b> {tr("api.copyNowNoyauOnlyKeeps")}</p>
          <div className="nya-code nya-secret"><code>{created.token}</code><CopyButton value={created.token} label={tr("plugins.copyToken")} /></div>
          <Snippets origin={origin} token={created.token} />
          <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setCreated(null)}>{tr("api.iCopiedToken")}</button></div>
        </div>
      )}

      <div className="nya-list">
        {tokens.length === 0 && <p className="nya-empty">{tr("api.noTokenOutsideClientsHave")}</p>}
        {tokens.map((token) => (
          <article key={token.id} className={`nya-token${token.expired ? " expired" : ""}`}>
            <div className="nya-token-main">
              <strong>{token.name} <span className={`nya-pill ${token.scope}`}>{scopeLabel(token.scope)}</span></strong>
              <small>
                {tr("api.created", day(token.createdAt))}
                {" · "}{token.expired ? tr("api.expired", day(token.expiresAt)) : token.expiresAt ? tr("common.expires", day(token.expiresAt)) : tr("common.noExpiry")}
                {" · "}{token.lastUsedAt ? tr("api.used", day(token.lastUsedAt)) : tr("api.neverUsedMasculine")}
              </small>
            </div>
            <button type="button" className={confirming === token.id ? "nya-danger confirm" : "nya-danger"} onClick={() => revoke(token.id)} onBlur={() => setConfirming(null)}>
              {confirming === token.id ? tr("common.confirmRevocation") : tr("common.revoke")}
            </button>
          </article>
        ))}
      </div>

      {!created && tokens.length > 0 && (
        <details className="nya-howto">
          <summary>{tr("api.connectClient")}</summary>
          <Snippets origin={origin} token={null} />
        </details>
      )}
    </section>
  );
}
