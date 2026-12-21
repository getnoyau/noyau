// SPDX-License-Identifier: AGPL-3.0-only
// Shown over every Noyau view while an agent controls this computer's screen: who, "Take back" to pause it, "Stop" to end it.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./screen-control.css";

const POLL_MS = 3000;

// isEnabled: the computer owner is here and at least one of their agents may use the screen; otherwise nothing is asked.
export function ScreenControlBanner({ api, isEnabled, onOpen }) {
  const [active, setActive] = useState(null);
  const [computer, setComputer] = useState(null);
  const headless = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => api("/api/screen-control").then((reply) => { setActive(reply?.active || null); setComputer(reply?.computer || null); }), [api]);
  useEffect(() => {
    if (!isEnabled) { setActive(null); setComputer(null); return undefined; }
    const poll = () => { if (!document.hidden && !headless.current) load().catch(() => {}); };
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

  const setMode = (mode) => run(async (base) => {
    await api(`${base}/mode`, { method: "PUT", body: JSON.stringify({ mode }) });
    setActive((current) => current && { ...current, mode, planApproved: false });
  });
  const stopAction = () => run((base) => api(`${base}/stop-action`, { method: "POST" }));

  headless.current = computer?.available === false;
  const request = computer?.enabled !== undefined ? computer.requests?.[0] : null;
  const answer = async (isAllowed) => {
    setIsBusy(true);
    setError("");
    try {
      await (isAllowed ? api("/api/screen-control/enabled", { method: "PUT", body: JSON.stringify({ enabled: true }) }) : api(`/api/screen-control/requests/${encodeURIComponent(request.sessionId)}/deny`, { method: "POST" }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsBusy(false);
      load().catch(() => {});
    }
  };
  const card = request && (
    <aside className="nyds-banner nyds-request" role="alertdialog" aria-label={tr("screenControl.requestTitle")} data-testid="computer-control-request">
      <span className="nyds-banner-text">
        <strong>{tr("screenControl.requestTitle")}</strong>
        <small className={error ? "is-error" : ""}>{error || tr("screenControl.requestBody", request.name || tr("common.agent"))}</small>
        <small>{tr("screenControl.requestWarning")}</small>
      </span>
      <button type="button" className="ny-btn" disabled={isBusy} onClick={() => answer(false)} data-testid="computer-control-request-deny">{tr("screenControl.requestDeny")}</button>
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={() => answer(true)} data-testid="computer-control-request-enable">{tr("screenControl.requestEnable")}</button>
    </aside>
  );
  const confirm = active?.confirm;
  const answerConfirm = (isApproved) => run((base) => api(`${base}/confirm/${encodeURIComponent(confirm.id)}/answer`, { method: "POST", body: JSON.stringify({ approved: isApproved }) }));
  const confirmCard = confirm && (
    <aside className="nyds-banner nyds-request" role="alertdialog" aria-label={tr("screenControl.confirmTitle")} data-testid="screen-control-confirm">
      <span className="nyds-banner-text">
        <strong>{tr(`screenControl.confirm.${confirm.kind === "sign-in" ? "signIn" : confirm.kind}`, active.name || tr("common.agent"))}</strong>
        <small>{confirm.summary}</small>
        <small className={error ? "is-error" : ""}>{error || tr(confirm.kind === "plan" ? "screenControl.confirmPlanHint" : "screenControl.confirmHint")}</small>
      </span>
      <button type="button" className="ny-btn" disabled={isBusy} onClick={() => onOpen(active.sessionId)} data-testid="screen-control-confirm-watch"><AppIcon name="eye" size={14} /><span>{tr("screenControl.watch")}</span></button>
      <button type="button" className="ny-btn" disabled={isBusy} onClick={() => answerConfirm(false)} data-testid="screen-control-confirm-decline">{tr("screenControl.confirmDecline")}</button>
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={() => answerConfirm(true)} data-testid="screen-control-confirm-approve">{tr("screenControl.confirmApprove")}</button>
    </aside>
  );
  // A pending approval replaces the banner: it carries Watch, and nothing stacks over the conversation.
  if (confirmCard) return <>{card}{confirmCard}</>;
  if (!active) return card || null;
  const name = active.name || tr("common.agent");
  const isAgentDriving = active.controller === "agent";
  const title = active.ask ? tr("screenControl.bannerAsk", name) : tr(isAgentDriving ? "screenControl.bannerAgent" : "screenControl.bannerYou", name);
  return (
    <>
    {card}
    <aside className={`nyds-banner${isAgentDriving ? " is-agent" : ""}`} role="status" data-testid="screen-control-banner" data-controller={active.controller}>
      <span className="nyds-banner-dot" aria-hidden="true" />
      <span className="nyds-banner-text">
        <strong>{title}</strong>
        {(error || active.ask) && <small className={error ? "is-error" : ""}>{error || active.ask.reason}</small>}
        {active.pendingStop && <small data-testid="screen-control-next">{tr("screenControl.nextAction", active.pendingStop.label)}</small>}
      </span>
      {active.pendingStop && <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} onClick={stopAction} data-testid="screen-control-stop-action">{tr("screenControl.stopAction")}</button>}
      <select className="nyds-mode" value={active.mode || "supervised"} disabled={isBusy} onChange={(event) => setMode(event.target.value)} aria-label={tr("screenControl.mode")} title={tr("screenControl.modeHint")} data-testid="screen-control-mode">
        <option value="supervised">{tr("screenControl.modeSupervised")}</option>
        <option value="autonomous">{tr("screenControl.modeAutonomous")}</option>
      </select>
      <button type="button" className={`ny-btn${active.ask ? " ny-btn--primary" : ""}`} onClick={() => onOpen(active.sessionId)} data-testid="screen-control-banner-open"><AppIcon name="eye" size={14} /><span>{tr("screenControl.watch")}</span></button>
      <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} title={tr("screenControl.stopHint")} onClick={stop} data-testid="screen-control-banner-stop">{tr("screenControl.stop")}</button>
      {!active.ask && <button type="button" className={`ny-btn${isAgentDriving ? " ny-btn--primary" : ""}`} disabled={isBusy} aria-busy={isBusy} onClick={() => setController(isAgentDriving ? "user" : "agent")} data-testid="screen-control-banner-control">{tr(isAgentDriving ? "screenControl.takeBack" : "screenControl.giveBack")}</button>}
    </aside>
    </>
  );
}
