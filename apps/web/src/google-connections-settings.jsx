// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { GOOGLE_CONNECTORS, connectorAccess, shortScope } from "../../../packages/shared/google-connectors.js";
import { describeApproval, GoogleApprovalFields, useGoogleApprovals } from "./google-approvals.jsx";
import { LOCALE, tr } from "./i18n.js";
import { isNative, openExternalPage } from "./native-mobile.js";
import { Checkbox } from "./ui/checkbox.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import "./google-connections-settings.css";

const COPY = {
  gmail: { read: "google.gmail.read", write: "google.gmail.write", writeTitle: "google.gmail.writeTitle" },
  calendar: { read: "google.calendar.read", write: "google.calendar.write", writeTitle: "google.calendar.writeTitle" },
  drive: { read: "google.drive.read", write: "google.drive.write", writeTitle: "google.drive.writeTitle" },
};
const when = (value) => new Date(value).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function ApprovalRow({ approval, deciding, onDecide }) {
  const { title } = describeApproval(approval);
  const busy = deciding === approval.id;
  return (
    <article className="google-conn-approval">
      <div>
        <strong>{title}</strong>
        <GoogleApprovalFields approval={approval} />
      </div>
      <div className="setting-push-actions">
        <button type="button" disabled={busy} onClick={() => onDecide(approval, false)}>{tr("google.deny")}</button>
        <button type="button" className="primary" disabled={busy} onClick={() => onDecide(approval, true)}>{busy ? tr("common.working") : tr("common.approve")}</button>
      </div>
    </article>
  );
}

function ConnectorRows({ connector, status, saving, onChange }) {
  const prefs = status.connectors?.[connector.id] || { enabled: false, write: false };
  const linked = Boolean(status.account);
  const access = connectorAccess(connector.id, status.account?.scopes);
  const granted = (status.account?.scopes || []).filter((scope) => [...connector.read, ...connector.write].includes(scope));
  const missing = linked && prefs.enabled && (!access.read || (prefs.write && !access.write));
  const chip = !prefs.enabled ? <span className="setting-muted">{tr("common.off")}</span>
    : !linked ? <span className="setting-muted">{tr("google.notLinked")}</span>
    : missing ? <span className="setting-warn">{tr("google.needsConsent")}</span>
    : <span className="setting-ok">{prefs.write ? tr("google.readWrite") : tr("common.readOnly")}</span>;
  const lastUsed = status.lastUsed?.[connector.id];
  return (
    <>
      <article className="google-conn-connector" data-connector={connector.id}>
        <div>
          <strong><span className="google-conn-name">{connector.label}</span>{chip}</strong>
          <small>{tr(COPY[connector.id].read)}{" "}{lastUsed ? tr("google.lastUsed", when(lastUsed)) : linked && prefs.enabled ? tr("google.notUsedYet") : ""}</small>
          {granted.length > 0 && <small className="google-conn-scopes">{granted.map((scope) => <code key={scope}>{shortScope(scope)}</code>)}</small>}
        </div>
        <SettingSwitch checked={prefs.enabled} disabled={saving} label={tr("google.useConnector", connector.label)} onChange={(enabled) => onChange(connector.id, { enabled })} />
      </article>
      {prefs.enabled && (
        <article className="google-conn-write" data-connector={connector.id}>
          <div>
            <strong>{tr(COPY[connector.id].writeTitle)}</strong>
            <small>{tr(COPY[connector.id].write)}</small>
          </div>
          <SettingSwitch checked={prefs.write} disabled={saving} label={tr(COPY[connector.id].writeTitle)} onChange={(write) => onChange(connector.id, { write })} />
        </article>
      )}
    </>
  );
}

// The mailbox agents under "Full autonomy" may have a site's code typed from, project by project. Nothing is chosen at first.
function CodeProjects({ status, saving, onChange }) {
  const { codeChoices = [], codeProjects = [] } = status;
  if (!status.account?.email || !status.connectors?.gmail?.enabled || !codeChoices.length) return null;
  const chosen = codeChoices.filter(({ id }) => codeProjects.includes(id));
  return (
    <article className="google-conn-codes" data-testid="google-code-projects">
      <div>
        <strong>{tr("google.codesTitle")}</strong>
        <small>{tr("google.codesHint", status.account.email)}</small>
        <details>
          <summary>{chosen.length ? tr("google.codesChosen", chosen.map(({ name }) => name).join(", ")) : tr("google.codesNone")}</summary>
          <div className="google-conn-code-list">
            {codeChoices.map(({ id, name }) => (
              <div key={id} className="google-conn-code-project">
                <Checkbox label={name} checked={codeProjects.includes(id)} disabled={saving} onChange={(event) => onChange(event.target.checked ? [...codeProjects, id] : codeProjects.filter((item) => item !== id))} />
                <span aria-hidden="true">{name}</span>
              </div>
            ))}
          </div>
        </details>
      </div>
    </article>
  );
}

export function GoogleConnectionsSettings({ api, isAdmin = false, onOpenAdmin = null }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [paste, setPaste] = useState(null);
  const approvals = useGoogleApprovals(api);

  const load = useCallback(() => api("/api/google/status").then((data) => { setStatus(data); setError(""); }).catch((failure) => setError(failure.message)), [api]);
  useEffect(() => {
    void load();
    // The consent may finish in another window or, on the phone, in the system browser.
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.data?.type !== "noyau:google-oauth-done") return;
      if (event.data.ok) { setNotice(tr("google.linked")); setPaste(null); } else setError(event.data.message || tr("google.linkFailed"));
      void load();
    };
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.removeEventListener("message", onMessage); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  const connect = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const start = await api("/api/google/connect", { method: "POST", body: "{}" });
      if (start.mode === "paste") setPaste({ url: "" });
      if (isNative) await openExternalPage(start.authorizeUrl);
      else if (!window.open(start.authorizeUrl, "noyau-google-oauth", "width=520,height=720")) window.location.assign(start.authorizeUrl);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  const finishPaste = async (event) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      setStatus(await api("/api/google/connect/finish", { method: "POST", body: JSON.stringify({ url: paste.url }) }));
      setPaste(null);
      setNotice(tr("google.linked"));
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  const disconnect = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const { revoked } = await api("/api/google/account", { method: "DELETE" });
      setNotice(revoked ? tr("google.disconnected") : tr("google.disconnectedLocally"));
      await load();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  const change = async (id, patch) => {
    setSaving(true); setError(""); setNotice("");
    setStatus((current) => ({ ...current, connectors: { ...current.connectors, [id]: { ...current.connectors[id], ...patch } } }));
    try {
      const next = await api("/api/google/connectors", { method: "PUT", body: JSON.stringify({ connectors: { [id]: patch } }) });
      setStatus(next);
      if (next.consentNeeded) setNotice(tr("google.consentForNewAccess"));
    } catch (failure) { await load(); setError(failure.message); } finally { setSaving(false); }
  };

  const changeCodes = async (projectIds) => {
    setSaving(true); setError(""); setNotice("");
    setStatus((current) => ({ ...current, codeProjects: projectIds }));
    try { setStatus(await api("/api/google/code-projects", { method: "PUT", body: JSON.stringify({ projectIds }) })); } catch (failure) { await load(); setError(failure.message); } finally { setSaving(false); }
  };

  if (!status) {
    return error ? <article><div><strong>Google</strong><small className="google-conn-error" role="alert">{error}</small></div></article>
      : <article className="google-conn-skeleton" aria-busy="true"><div><strong>Google</strong><small className="ny-skeleton">{tr("common.loading")}</small></div></article>;
  }

  if (!status.configured) {
    return (
      <article className="google-conn-account">
        <div>
          <strong>Google</strong>
          <small>{isAdmin ? tr("google.adminSetupHint") : tr("google.memberSetupHint")}</small>
        </div>
        {isAdmin && onOpenAdmin && <button type="button" className="primary" onClick={onOpenAdmin}>{tr("google.setUp")}</button>}
      </article>
    );
  }

  const account = status.account;
  const needsConsent = Boolean(account && !account.needsReconnect && status.missingScopes?.length);
  return (
    <>
      <article className="google-conn-account">
        <div>
          <strong>
            <span className="google-conn-name">{tr("google.account")}</span>
            {account ? (account.needsReconnect ? <span className="setting-warn">{tr("google.reconnectNeeded")}</span> : <span className="setting-ok">{tr("common.connected")}</span>) : <span className="setting-muted">{tr("common.notConnected")}</span>}
          </strong>
          <small>{account ? tr("google.accountLinked", account.email || "Google", account.connectedAt ? when(account.connectedAt) : "") : tr("google.accountIntro")}</small>
          {account && status.testing && <small>{tr("google.testingNote")}</small>}
        </div>
        <div className="setting-push-actions">
          {account && <button type="button" className="danger-action" disabled={busy} onClick={disconnect}>{tr("common.disconnect")}</button>}
          {(!account || account.needsReconnect || needsConsent) && (
            <button type="button" className="primary" disabled={busy} onClick={connect}>
              {!account ? tr("google.connect") : account.needsReconnect ? tr("common.reconnect") : tr("google.grantAccess")}
            </button>
          )}
        </div>
      </article>
      {paste && (
        <article className="google-conn-paste">
          <div>
            <strong>{tr("google.pasteTitle")}</strong>
            <small>{tr("google.pasteHint")}</small>
          </div>
          <form className="google-conn-paste-form" onSubmit={finishPaste}>
            <input value={paste.url} onChange={(event) => setPaste({ url: event.target.value })} placeholder="http://127.0.0.1:8765/?state=…&code=…" aria-label={tr("google.pasteTitle")} autoCapitalize="none" spellCheck={false} />
            <button type="submit" className="primary" disabled={busy || !paste.url.trim()}>{tr("google.finish")}</button>
          </form>
        </article>
      )}
      {(error || approvals.error) && <article className="google-conn-message"><small className="google-conn-error" role="alert">{error || approvals.error}</small></article>}
      {notice && <article className="google-conn-message"><small className="google-conn-notice" role="status">{notice}</small></article>}
      {approvals.pending.map((approval) => <ApprovalRow key={approval.id} approval={approval} deciding={approvals.deciding} onDecide={approvals.decide} />)}
      {GOOGLE_CONNECTORS.map((connector) => <ConnectorRows key={connector.id} connector={connector} status={status} saving={saving} onChange={change} />)}
      <CodeProjects status={status} saving={saving} onChange={changeCodes} />
      <article className="google-conn-privacy">
        <div><small>{tr("google.privacy")}</small></div>
      </article>
    </>
  );
}
