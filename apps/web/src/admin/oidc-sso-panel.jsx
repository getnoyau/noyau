// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { LOCALE, tr } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { keepsStoredKey } from "../../../../packages/shared/stored-key.js";

const PROVISIONING_OPTIONS = [
  { value: "existing", label: "oidc.provisionExisting" },
  { value: "pending", label: "oidc.provisionPending" },
  { value: "auto", label: "oidc.provisionAuto" },
];

// Sign-ins whose address matches an account without being confirmed by the provider: linked by hand, or dismissed.
function OidcLinkRequests({ api }) {
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("/api/admin/oidc/link-requests").then((data) => { if (active) setRequests(data?.requests || []); }).catch(() => {});
    return () => { active = false; };
  }, [api]);
  const resolve = async (request, verb) => {
    setBusy(request.id); setError("");
    try {
      const data = await api(`/api/admin/oidc/link-requests/${encodeURIComponent(request.id)}/${verb}`, { method: "POST" });
      setRequests(data?.requests || []);
    } catch (failure) { setError(failure.message || tr("common.actionFailed")); } finally { setBusy(""); }
  };
  if (!requests.length) return null;
  return (
    <div className="nyadm-oidc-links" role="group" aria-label={tr("oidc.linkRequests")}>
      <div className="nyadm-oidc-links-head">
        <strong>{tr("oidc.linkRequests")}</strong>
        <small>{tr("oidc.linkRequestsHint")}</small>
      </div>
      {requests.map((request) => (
        <article key={request.id}>
          <div>
            <strong>{request.name || request.email}</strong>
            <small>{request.email} · {new Date(request.requestedAt).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" })}</small>
            <small>{tr("oidc.linkSubject", request.sub)}</small>
          </div>
          <div className="nyadm-oidc-actions">
            <button type="button" className="nyadm-ghost" disabled={Boolean(busy)} onClick={() => resolve(request, "dismiss")}>{tr("common.dismiss")}</button>
            <button type="button" className="nyadm-ghost" disabled={Boolean(busy)} onClick={() => resolve(request, "link")}>{tr("oidc.linkTo", request.profile.name)}</button>
          </div>
        </article>
      ))}
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </div>
  );
}

export function OidcSsoPanel({ api }) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [initialEnabled, setInitialEnabled] = useState(false);
  const [savedIssuer, setSavedIssuer] = useState("");
  const [form, setForm] = useState({
    enabled: false,
    providerName: "SSO",
    issuer: "",
    clientId: "",
    clientSecret: "",
    hasClientSecret: false,
    provisioning: "existing",
    allowedDomains: "",
    callbackUrl: `${window.location.origin}/api/auth/oidc/callback`,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api("/api/admin/oidc");
      const enabled = Boolean(data?.enabled);
      setInitialEnabled(enabled);
      setSavedIssuer(data?.issuer || "");
      if (enabled) setExpanded(true);
      setForm({
        enabled,
        providerName: data?.providerName || "SSO",
        issuer: data?.issuer || "",
        clientId: data?.clientId || "",
        clientSecret: "",
        hasClientSecret: Boolean(data?.hasClientSecret),
        provisioning: data?.provisioning || "existing",
        allowedDomains: Array.isArray(data?.allowedDomains) ? data.allowedDomains.join(", ") : "",
        callbackUrl: data?.callbackUrl || `${window.location.origin}/api/auth/oidc/callback`,
      });
    } catch (failure) {
      setError(failure.message || tr("oidc.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const save = async (event, overrides = {}) => {
    event?.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = { ...form, ...overrides };
      const payload = {
        enabled: Boolean(next.enabled),
        providerName: next.providerName,
        issuer: next.issuer,
        clientId: next.clientId,
        provisioning: next.provisioning,
        allowedDomains: next.allowedDomains,
      };
      if (next.clientSecret.trim()) payload.clientSecret = next.clientSecret.trim();
      if (overrides.clearClientSecret) payload.clearClientSecret = true;
      const saved = await api("/api/admin/oidc", { method: "PUT", body: JSON.stringify(payload) });
      const savedEnabled = Boolean(saved?.enabled);
      setInitialEnabled(savedEnabled);
      setSavedIssuer(saved?.issuer || "");
      setForm((prev) => ({
        ...prev,
        enabled: savedEnabled,
        providerName: saved?.providerName || "SSO",
        issuer: saved?.issuer || "",
        clientId: saved?.clientId || "",
        clientSecret: "",
        hasClientSecret: Boolean(saved?.hasClientSecret),
        provisioning: saved?.provisioning || "existing",
        allowedDomains: Array.isArray(saved?.allowedDomains) ? saved.allowedDomains.join(", ") : "",
        callbackUrl: saved?.callbackUrl || prev.callbackUrl,
      }));
      setNotice(tr("oidc.saved"));
    } catch (failure) {
      setError(failure.message || tr("oidc.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const testDiscovery = async () => {
    if (!form.issuer.trim()) { setError(tr("oidc.enterIssuerFirst")); return; }
    setTesting(true);
    setError("");
    setNotice("");
    try {
      const res = await api("/api/admin/oidc/test", { method: "POST", body: JSON.stringify({ issuer: form.issuer.trim() }) });
      setNotice(tr("oidc.discoveryOk", res.jwksKeys, res.issuer));
    } catch (failure) {
      setError(failure.message || tr("oidc.discoveryFailed"));
    } finally {
      setTesting(false);
    }
  };

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(form.callbackUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard unavailable */ }
  };

  const showDetails = form.enabled || expanded || form.enabled !== initialEnabled;

  return (
    <section className="panel nyadm-card nyadm-oidc">
      <header className="nyadm-head">
        <div>
          <strong>SSO (OpenID Connect)</strong>
          <p>{tr("oidc.desc")}</p>
        </div>
        <span className={`nyadm-chip${form.enabled ? " accent" : ""}`}>{form.enabled ? tr("common.active") : tr("common.off")}</span>
      </header>
      <OidcLinkRequests api={api} />
      {loading ? (
        <p className="nyadm-empty">{tr("oidc.loading")}</p>
      ) : (
        <form className="nyadm-oidc-form" onSubmit={save}>
          <div className="nyadm-oidc-toggle">
            <div>
              <strong>{tr("oidc.enable")}</strong>
              <small>{tr("oidc.enableHint", form.providerName || "SSO")}</small>
            </div>
            <SettingSwitch
              checked={form.enabled}
              disabled={busy}
              label={tr("oidc.enable")}
              onChange={(checked) => {
                setForm((prev) => ({ ...prev, enabled: checked }));
                if (checked) setExpanded(true);
              }}
            />
          </div>

          {!showDetails ? (
            <div className="nyadm-oidc-collapsed">
              <button type="button" className="nyadm-ghost" onClick={() => setExpanded(true)}>
                {tr("oidc.configure")}
              </button>
            </div>
          ) : (
            <>
              <div className="nyadm-oidc-grid">
                <label className="nyadm-field">
                  <span>{tr("oidc.providerLabel")}</span>
                  <input value={form.providerName} onChange={(e) => setForm((p) => ({ ...p, providerName: e.target.value }))} placeholder="Authentik / Keycloak / Okta" maxLength={40} />
                </label>
                <label className="nyadm-field">
                  <span>{tr("oidc.issuerUrl")}</span>
                  <input value={form.issuer} onChange={(e) => setForm((p) => ({ ...p, issuer: e.target.value }))} placeholder="https://auth.example.com/application/o/noyau" autoCapitalize="none" spellCheck={false} />
                </label>
                <label className="nyadm-field">
                  <span>{tr("oidc.clientId")}</span>
                  <input value={form.clientId} onChange={(e) => setForm((p) => ({ ...p, clientId: e.target.value }))} placeholder="noyau-client-id" autoCapitalize="none" spellCheck={false} />
                </label>
                <label className="nyadm-field">
                  <span>{tr("oidc.clientSecret")}</span>
                  <div className="nyadm-oidc-secret">
                    <input type="password" value={form.clientSecret} onChange={(e) => setForm((p) => ({ ...p, clientSecret: e.target.value }))} placeholder={form.hasClientSecret ? (keepsStoredKey(savedIssuer, form.issuer) ? tr("oidc.clientSecretSaved") : tr("common.keyAgainNewAddress")) : tr("oidc.clientSecretPaste")} autoComplete="new-password" />
                    {form.hasClientSecret && <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => save(null, { clearClientSecret: true })}>{tr("common.clear")}</button>}
                  </div>
                </label>
                <div className="nyadm-field">
                  <span>{tr("oidc.provisioning")}</span>
                  <MenuSelect className="setting-select" value={form.provisioning} onChange={(provisioning) => setForm((p) => ({ ...p, provisioning }))} label={tr("oidc.provisioning")} options={PROVISIONING_OPTIONS.map((option) => ({ ...option, label: tr(option.label) }))} />
                </div>
                <label className="nyadm-field">
                  <span>{tr("oidc.allowedDomains")}</span>
                  <input value={form.allowedDomains} onChange={(e) => setForm((p) => ({ ...p, allowedDomains: e.target.value }))} placeholder="acme.com, studio.dev" autoCapitalize="none" spellCheck={false} />
                </label>
              </div>

              <div className="nyadm-oidc-callback">
                <span className="nyadm-oidc-callback-label">{tr("oidc.callbackUri")}</span>
                <code>{form.callbackUrl}</code>
                <button type="button" className="nyadm-ghost" onClick={copyCallback}>{copied ? tr("common.copied") : tr("common.copy")}</button>
              </div>

              {error && <p className="nyadm-error" role="alert">{error}</p>}
              {notice && <p className="nyadm-oidc-notice" role="status">{notice}</p>}

              <div className="nyadm-oidc-actions">
                <button type="button" className="nyadm-ghost" disabled={testing || busy || !form.issuer.trim()} onClick={testDiscovery}>
                  {testing ? tr("oidc.testing") : tr("oidc.testDiscovery")}
                </button>
                <button type="submit" className="nyadm-primary" disabled={busy}>
                  {busy ? tr("common.saving") : tr("oidc.save")}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </section>
  );
}
