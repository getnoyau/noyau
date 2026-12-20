// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks to connect a service of a plugin with a value of the project's vault: what will be used, never the value.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "../google-approvals.css";

const REFRESH_MS = 10_000;

export const connectTitle = (request) => tr("plugins.connectTitle", request.agent.name, request.service.title);

// This agent's requests waiting for the owner, polled while visible. One that failed stays until the owner closes it.
export function usePluginConnections(api, sessionId, { enabled = true } = {}) {
  const [requests, setRequests] = useState([]);
  const [failed, setFailed] = useState([]);
  const [deciding, setDeciding] = useState("");
  const [errors, setErrors] = useState({});
  const load = useCallback(() => api(`/api/plugin-connections?session=${encodeURIComponent(sessionId)}`).then((data) => setRequests((data?.requests || []).filter((item) => item.status === "pending"))).catch(() => {}), [api, sessionId]);
  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load, enabled]);

  // password: opens the project's vault first when it is locked.
  const decide = async (request, isAllowed, password = "") => {
    setDeciding(request.id);
    setErrors((all) => ({ ...all, [request.id]: "" }));
    try {
      if (password) await api(`/api/projects/${encodeURIComponent(request.project.id)}/vault/unlock`, { method: "POST", body: JSON.stringify({ password }) });
      const { request: next } = await api(`/api/plugin-connections/${encodeURIComponent(request.id)}/${isAllowed ? "allow" : "refuse"}`, { method: "POST", body: "{}" });
      setRequests((list) => list.filter((item) => item.id !== next.id));
      if (next.status === "failed") setFailed((list) => [...list, next]);
    } catch (failure) {
      setErrors((all) => ({ ...all, [request.id]: failure.message }));
      await load();
    } finally { setDeciding(""); }
  };
  const close = (id) => setFailed((list) => list.filter((item) => item.id !== id));
  return { pending: requests, failed, decide, deciding, errors, close };
}

function ConnectFields({ request }) {
  const fields = [
    ["plugin", tr("plugins.plugin"), request.plugin.name],
    ["service", tr("common.service"), request.service.title],
    ...(request.forProject ? [["project", tr("common.project"), request.forProject.name]] : []),
    ["vault", tr("common.vault"), request.project.name],
    ["secret", tr("automations.secret"), `${request.entry} · ${request.secret}`],
  ];
  return <dl className="google-approval-fields">{fields.map(([key, label, value]) => <div key={key}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function PluginConnectCard({ request, isBusy = false, error = "", onDecide, onClose }) {
  const [password, setPassword] = useState("");
  const title = connectTitle(request);
  const hasFailed = request.status === "failed";
  const needsUnlock = !hasFailed && request.isVaultLocked;
  const allow = (event) => {
    event.preventDefault();
    if (isBusy || (needsUnlock && !password)) return;
    setPassword("");
    onDecide(request, true, needsUnlock ? password : "");
  };
  return (
    <form className="agent-chat-secret-card" aria-label={title} data-testid="plugin-connect-card" onSubmit={allow}>
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="lock" size={15} /><strong>{title}</strong></span>
        <span className="agent-chat-secret-badge">{tr(hasFailed ? "plugins.connectFailed" : "plugins.connectBadge")}</span>
      </div>
      <ConnectFields request={request} />
      {!hasFailed && <p className="agent-chat-secret-badge plugin-connect-note">{tr(needsUnlock ? "plugins.connectLocked" : "plugins.connectNote")}</p>}
      {needsUnlock && <div className="agent-chat-secret-row"><div className="agent-chat-secret-input-wrap">
        <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={tr("vault.masterPassword")} aria-label={tr("vault.masterPassword")} />
      </div></div>}
      {(error || request.error) && <p className="agent-chat-secret-error" role="alert">{error || request.error}</p>}
      <div className="agent-chat-secret-row google-approval-actions">
        {hasFailed ? <button type="button" className="ghost agent-chat-secret-decline" onClick={() => onClose(request.id)}>{tr("common.close")}</button> : <>
          <button type="button" className="ghost agent-chat-secret-decline" disabled={isBusy} onClick={() => onDecide(request, false)}>{tr("chromeExtension.refuse")}</button>
          <button type="submit" className="primary agent-chat-secret-save" disabled={isBusy || (needsUnlock && !password)}>{isBusy ? tr("common.working") : tr(needsUnlock ? "plugins.unlockAndAllow" : "connect.allow")}</button>
        </>}
      </div>
    </form>
  );
}
