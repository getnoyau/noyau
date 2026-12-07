// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { GOOGLE_CONNECTORS, GOOGLE_IDENTITY_SCOPES, shortScope } from "../../../../packages/shared/google-connectors.js";
import { tr } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";

// Every scope a member may grant: the consent screen must list them all.
const ALL_SCOPES = [...GOOGLE_IDENTITY_SCOPES, ...GOOGLE_CONNECTORS.flatMap((connector) => [...connector.read, ...connector.write])];
const CLIENT_TYPES = [{ value: "web", label: "googleAdmin.typeWeb" }, { value: "desktop", label: "googleAdmin.typeDesktop" }];
const CONSOLE = "https://console.cloud.google.com";
const CALLBACK_PATH = "/api/google/oauth/callback";

function CopyValue({ label, value }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard unavailable */ }
  };
  return (
    <div className="nyadm-oidc-callback">
      <span className="nyadm-oidc-callback-label">{label}</span>
      <code>{value}</code>
      <button type="button" className="nyadm-ghost" onClick={copy}>{copied ? tr("common.copied") : tr("common.copy")}</button>
    </div>
  );
}

// Exact Google Cloud console steps; the redirect address and scopes come from this instance.
// Follows the address being typed, so the admin copies what will be saved.
const callbackFor = (origin, fallback) => { try { return new URL(CALLBACK_PATH, origin).href; } catch { return fallback; } };

function SetupGuide({ form }) {
  const desktop = form.clientType === "desktop";
  return (
    <details className="nyadm-google-guide" open={!form.configured}>
      <summary>{tr("googleAdmin.guideTitle")}</summary>
      <ol>
        <li>{tr("googleAdmin.step1")} <a href={`${CONSOLE}/projectcreate`} target="_blank" rel="noopener noreferrer">console.cloud.google.com</a></li>
        <li>{tr("googleAdmin.step2")} <a href={`${CONSOLE}/apis/library`} target="_blank" rel="noopener noreferrer">{tr("googleAdmin.apiLibrary")}</a></li>
        <li>{tr("googleAdmin.step3")}</li>
        <li>{tr("googleAdmin.step4")}<CopyValue label={tr("googleAdmin.scopes")} value={ALL_SCOPES.join(" ")} /><span className="nyadm-google-scopes">{ALL_SCOPES.map((scope) => <code key={scope}>{shortScope(scope)}</code>)}</span></li>
        <li>{desktop ? tr("googleAdmin.step5Desktop") : tr("googleAdmin.step5Web")}{!desktop && <CopyValue label={tr("googleAdmin.redirectUri")} value={callbackFor(form.redirectOrigin, form.webRedirectUri)} />}</li>
        <li>{tr("googleAdmin.step6")}</li>
      </ol>
      <p>{tr("googleAdmin.testingExplained")}</p>
    </details>
  );
}

export function GoogleClientPanel({ api }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Defaults keep the form usable when the server answers with a partial or empty config.
  const apply = (data) => setForm({ clientType: "web", testing: true, ...data, clientId: data?.clientId || "", clientSecret: "", redirectOrigin: data?.redirectOrigin || window.location.origin });
  const load = useCallback(() => api("/api/admin/google").then(apply).catch((failure) => setError(failure.message)), [api]);
  useEffect(() => { void load(); }, [load]);

  const save = async (event, overrides = {}) => {
    event?.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const next = { ...form, ...overrides };
      const payload = { clientId: next.clientId.trim(), clientType: next.clientType, testing: next.testing, redirectOrigin: next.redirectOrigin.trim() };
      if (next.clientSecret.trim()) payload.clientSecret = next.clientSecret.trim();
      if (overrides.clearClientSecret) payload.clearClientSecret = true;
      apply(await api("/api/admin/google", { method: "PUT", body: JSON.stringify(payload) }));
      setNotice(tr("googleAdmin.saved"));
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  if (!form) {
    return <section className="panel nyadm-card"><header className="nyadm-head"><div><strong>Google</strong><p>{error || tr("common.loading")}</p></div></header></section>;
  }
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  return (
    <section className="panel nyadm-card nyadm-google">
      <header className="nyadm-head">
        <div>
          <strong>{tr("googleAdmin.title")}</strong>
          <p>{tr("googleAdmin.description")}</p>
        </div>
        <span className={`nyadm-chip${form.configured ? " accent" : ""}`}>{form.configured ? tr("googleAdmin.linkedAccounts", form.linkedAccounts) : tr("googleAdmin.notSetUp")}</span>
      </header>
      <form className="nyadm-oidc-form" onSubmit={save}>
        <SetupGuide form={form} />
        <div className="nyadm-oidc-grid">
          <div className="nyadm-field">
            <span>{tr("googleAdmin.clientType")}</span>
            <MenuSelect className="setting-select" value={form.clientType} onChange={(clientType) => setForm((current) => ({ ...current, clientType }))} label={tr("googleAdmin.clientType")} options={CLIENT_TYPES.map((option) => ({ ...option, label: tr(option.label) }))} />
          </div>
          <label className="nyadm-field">
            <span>{tr("googleAdmin.publicAddress")}</span>
            <input value={form.redirectOrigin} onChange={set("redirectOrigin")} placeholder="https://noyau.example.com" autoCapitalize="none" spellCheck={false} disabled={form.clientType === "desktop"} />
          </label>
          <label className="nyadm-field">
            <span>{tr("oidc.clientId")}</span>
            <input value={form.clientId} onChange={set("clientId")} placeholder="1234-abcd.apps.googleusercontent.com" autoCapitalize="none" spellCheck={false} />
          </label>
          <label className="nyadm-field">
            <span>{tr("googleAdmin.clientSecret")}</span>
            <div className="nyadm-oidc-secret">
              <input type="password" value={form.clientSecret} onChange={set("clientSecret")} placeholder={form.hasClientSecret ? tr("oidc.clientSecretSaved") : tr("oidc.clientSecretPaste")} autoComplete="new-password" />
              {form.hasClientSecret && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => save(null, { clearClientSecret: true })}>{tr("common.clear")}</button>}
            </div>
          </label>
        </div>
        <div className="nyadm-oidc-toggle">
          <div>
            <strong>{tr("googleAdmin.testingMode")}</strong>
            <small>{tr("googleAdmin.testingModeHint")}</small>
          </div>
          <SettingSwitch checked={form.testing} disabled={busy} label={tr("googleAdmin.testingMode")} onChange={(testing) => setForm((current) => ({ ...current, testing }))} />
        </div>
        {error && <p className="nyadm-error" role="alert">{error}</p>}
        {notice && <p className="nyadm-oidc-notice" role="status">{notice}</p>}
        <div className="nyadm-oidc-actions">
          <button type="submit" className="nyadm-primary" disabled={busy || !form.clientId.trim()}>{busy ? tr("common.saving") : tr("common.save")}</button>
        </div>
      </form>
    </section>
  );
}
