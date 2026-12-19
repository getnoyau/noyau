// SPDX-License-Identifier: AGPL-3.0-only
// Shown over every Noyau view while an agent controls this computer's screen: who, "Take back" to pause it, "Stop" to end it.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./screen-control.css";

const POLL_MS = 3000;

// isEnabled: the computer owner is here and at least one of their agents may use the screen; otherwise nothing is asked.
export function ScreenControlBanner({ api, isEnabled, onOpen }) {
  const [active, setActive] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => api("/api/screen-control").then((reply) => setActive(reply?.active || null)), [api]);
  useEffect(() => {
    if (!isEnabled) { setActive(null); return undefined; }
    const poll = () => { if (!document.hidden) load().catch(() => {}); };
    poll();
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [isEnabled, load]);

  async function run(work) {
    setIsBusy(true);
    setError("");
    try {
      await work(`/api/sessions/${encodeURIComponent(active.sessionId)}/screen`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsBusy(false);
      load().catch(() => {});
    }
  }

  const setController = (controller) => run(async (base) => {
    const state = await api(`${base}/control`, { method: "POST", body: JSON.stringify({ controller }) });
    setActive((current) => current && { ...current, controller: state.controller, ask: state.ask });
  });
  const stop = () => run(async (base) => {
    await api(`${base}/stop`, { method: "POST" });
    setActive(null);
  });

  if (!active) return null;
  const name = active.name || tr("common.agent");
  const isAgentDriving = active.controller === "agent";
  const title = active.ask ? tr("screenControl.bannerAsk", name) : tr(isAgentDriving ? "screenControl.bannerAgent" : "screenControl.bannerYou", name);
  return (
    <aside className={`nyds-banner${isAgentDriving ? " is-agent" : ""}`} role="status" data-testid="screen-control-banner" data-controller={active.controller}>
      <span className="nyds-banner-dot" aria-hidden="true" />
      <span className="nyds-banner-text">
        <strong>{title}</strong>
        {(error || active.ask) && <small className={error ? "is-error" : ""}>{error || active.ask.reason}</small>}
      </span>
      <button type="button" className={`ny-btn${active.ask ? " ny-btn--primary" : ""}`} onClick={() => onOpen(active.sessionId)} data-testid="screen-control-banner-open"><AppIcon name="eye" size={14} /><span>{tr("screenControl.watch")}</span></button>
      <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} title={tr("screenControl.stopHint")} onClick={stop} data-testid="screen-control-banner-stop">{tr("screenControl.stop")}</button>
      {!active.ask && <button type="button" className={`ny-btn${isAgentDriving ? " ny-btn--primary" : ""}`} disabled={isBusy} aria-busy={isBusy} onClick={() => setController(isAgentDriving ? "user" : "agent")} data-testid="screen-control-banner-control">{tr(isAgentDriving ? "screenControl.takeBack" : "screenControl.giveBack")}</button>}
    </aside>
  );
}
