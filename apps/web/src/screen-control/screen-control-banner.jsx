// SPDX-License-Identifier: AGPL-3.0-only
// Shown over every Noyau view while an agent controls this computer's screen: who, "Take back" to pause it, "Stop" to end it.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { usePhone } from "../use-phone.js";
import { BannerStrip, FoldButton } from "./banner-strip.jsx";
import { ConfirmCard } from "./confirm-card.jsx";
import { LeftTabsCard } from "./left-tabs.jsx";
import { ModeSelect, StopActionButton, supervisionLine } from "./supervision.jsx";
import { UnattendedHost } from "./unattended.jsx";
import { useScreenEvents } from "./use-screen-events.js";
import { useWatchedScreen } from "./watched-screen.js";
import "./screen-control.css";
import { stopKeyName } from "./stop-keys.js";
import { errorKey, NEED_KEYS } from "./setup-steps.js";
import { openComputerSetup, publishComputer } from "./setup-store.js";
import { PhoneScreenSheet, PhoneScreenSign } from "./phone-sheet.jsx";
import { markTab } from "./tab-signal.js";
import { publishScreenHolder, setScreenSignHidden, turnOf, useScreenHolder } from "./screen-holder.js";

const POLL_MS = 3000;
const LIVE_FIELDS = ["controller", "isKeptWaiting", "ask", "confirm", "mode", "unattended", "planApproved", "pendingStop"];

const SWIPE_PX = 40;
// A swipe to either side puts the pill away, like a notification.
function swipeAway(dismiss) {
  let from = null;
  return {
    onPointerDown: (event) => { from = event.clientX; },
    onPointerUp: (event) => { if (from !== null && Math.abs(event.clientX - from) > SWIPE_PX) dismiss(); from = null; },
    onPointerCancel: () => { from = null; },
  };
}

export function ScreenControlBanner(props) {
  return <><BannerOfNow {...props} /><UnattendedHost api={props.api} /></>;
}

// isEnabled: the computer owner is here and at least one of their agents may use the screen; otherwise nothing is asked.
function BannerOfNow({ api, isEnabled, onOpen }) {
  const [polled, setActive] = useState(null);
  const [computer, setComputer] = useState(null);
  // Agents whose plan waits for an answer: they have no screen, another agent may be using it.
  const [plans, setPlans] = useState([]);
  const headless = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  // A missing thing is said once: put aside, it is not popped up again by the next attempt.
  const [putAside, setPutAside] = useState("");
  useEffect(() => { publishComputer(computer); }, [computer]);
  // Folded to a pill until the person opens it; a turn on the screen starts folded.
  const [openTurn, setOpenTurn] = useState("");
  const holder = useScreenHolder();
  const isPhone = usePhone();
  useEffect(() => { publishScreenHolder(polled); }, [polled]);
  // Gone with the owner: what it told the rest of the app no longer holds.
  useEffect(() => () => { publishComputer(null); publishScreenHolder(null); }, []);
  const load = useCallback(() => api("/api/screen-control").then((reply) => { setActive(reply?.active || null); setComputer(reply?.computer || null); setPlans(reply?.plans || []); }), [api]);
  useEffect(() => {
    if (!isEnabled) { setActive(null); setComputer(null); setPlans([]); return undefined; }
    // Also while hidden: the tab's title has to say that something waits.
    const poll = () => { if (!headless.current) load().catch(() => {}); };
    poll();
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [isEnabled, load]);

  const reload = useCallback(() => { load().catch(() => {}); }, [load]);
  const watchedId = useWatchedScreen();
  const isWatched = Boolean(polled) && watchedId === polled.sessionId;
  const live = useScreenEvents(isWatched ? null : polled?.sessionId, reload);
  const active = polled && live ? { ...polled, ...Object.fromEntries(LIVE_FIELDS.map((field) => [field, live[field]])), step: live.steps?.at(-1) || polled.step } : polled;

  const isWaiting = Boolean(computer?.requests?.length || plans.length || active?.confirm || active?.ask || active?.isKeptWaiting);
  useEffect(() => { markTab(isWaiting); return () => markTab(false); }, [isWaiting]);

  async function run(work, sessionId = active.sessionId) {
    setIsBusy(true);
    setError("");
    try {
      await work(`/api/sessions/${encodeURIComponent(sessionId)}/screen`);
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

  // A computer that can never be controlled is not asked again; a Mac that misses its helper is.
  headless.current = computer?.available === false && !computer.hasHelperApp;
  const request = computer?.enabled !== undefined ? computer.requests?.[0] : null;
  const answer = async (isAllowed) => {
    setIsBusy(true);
    setError("");
    try {
      if (!isAllowed) await api(`/api/screen-control/requests/${encodeURIComponent(request.sessionId)}/deny`, { method: "POST" });
      else {
        if (!request.paused || !computer.enabled) await api("/api/screen-control/enabled", { method: "PUT", body: JSON.stringify({ enabled: true }) });
        // A paused agent goes on only by its own "Let it continue".
        if (request.paused) await api(`/api/sessions/${encodeURIComponent(request.sessionId)}/screen/resume`, { method: "POST" });
      }
    } catch (failure) {
      setError(tr(errorKey(failure)));
    } finally {
      setIsBusy(false);
      load().catch(() => {});
    }
  };
  const need = request && computer.need;
  const setupPopup = need && putAside !== need && (
    <aside className="nyds-banner nyds-request" role="alertdialog" aria-label={tr("computerSetup.waiting.heading")} data-testid="computer-setup-popup">
      <span className="nyds-banner-text">
        <strong>{tr("computerSetup.waiting.title", request.name || tr("common.agent"))}</strong>
        <small>{tr(NEED_KEYS[need])}</small>
        <small className="computer-setup-phone">{tr("computerSetup.onTheComputer")}</small>
      </span>
      <button type="button" className="ny-btn" onClick={() => setPutAside(need)} data-testid="computer-setup-later">{tr("computerSetup.later")}</button>
      <button type="button" className="ny-btn ny-btn--primary" onClick={() => { setPutAside(need); openComputerSetup(); }} data-testid="computer-setup-finish">{tr("computerSetup.finish")}</button>
    </aside>
  );
  // A Stop that will not survive a restart is said wherever the person is: the chord has no other way to tell them.
  const unsaved = computer?.off?.find((agent) => agent.unsaved);
  const unsavedCard = unsaved && putAside !== `unsaved-${unsaved.sessionId}` && (
    <aside className="nyds-banner nyds-request" role="alert" data-testid="screen-control-unsaved">
      <span className="nyds-banner-text"><strong>{unsaved.name || tr("common.agent")}</strong><small className="is-error">{tr("screenControl.pauseNotSaved")}</small></span>
      <button type="button" className="ny-btn" onClick={() => setPutAside(`unsaved-${unsaved.sessionId}`)}>{tr("common.close")}</button>
    </aside>
  );
  const card = unsavedCard || setupPopup || (request && !need && (
    <aside className="nyds-banner nyds-request" role="alertdialog" aria-label={tr(request.paused ? "screenControl.requestPausedTitle" : "screenControl.requestTitle")} data-testid="computer-control-request">
      <span className="nyds-banner-text">
        <strong>{tr(request.paused ? "screenControl.requestPausedTitle" : "screenControl.requestTitle")}</strong>
        <small className={error ? "is-error" : ""}>{error || tr(request.paused ? "screenControl.requestPausedBody" : "screenControl.requestBody", request.name || tr("common.agent"))}</small>
        <small>{tr("screenControl.requestWarning", stopKeyName())}</small>
      </span>
      <button type="button" className="ny-btn" disabled={isBusy} onClick={() => answer(false)} data-testid="computer-control-request-deny">{tr("screenControl.requestDeny")}</button>
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={() => answer(true)} data-testid="computer-control-request-enable">{tr(request.paused ? "screenControl.resume" : "screenControl.requestEnable")}</button>
    </aside>
  ));
  // One card at a time, and first whatever stops the agent on the screen; its Stop stays in the pill beside a plan.
  const isTurnNeeded = Boolean(active?.ask || active?.isKeptWaiting);
  const plan = !card && !isTurnNeeded ? plans[0] : null;
  const asked = active?.confirm && !isWatched ? active : plan;
  const confirm = asked?.confirm;
  const answerConfirm = (isApproved) => run((base) => api(`${base}/confirm/${encodeURIComponent(confirm.id)}/answer`, { method: "POST", body: JSON.stringify({ approved: isApproved }) }), asked.sessionId);
  const confirmCard = confirm && <ConfirmCard key={confirm.id} confirm={confirm} name={asked.name || tr("common.agent")} error={error} isBusy={isBusy} onAnswer={answerConfirm} onWatch={asked === active ? () => onOpen(active.sessionId) : undefined} />;
  const isPlanShown = Boolean(confirmCard) && asked === plan;
  // A pending approval replaces the banner: it carries Watch, and nothing stacks over the conversation.
  if (isWatched) return card || confirmCard || null;
  if (confirmCard && !(isPlanShown && active)) return <>{card}{confirmCard}</>;
  const left = computer?.leftTabs;
  const leftKey = `left-${left?.stuck.map((item) => item.id).join("-")}`;
  if (!active) return card || <LeftTabsCard api={api} leftTabs={left} isPutAside={putAside === leftKey} onLater={() => setPutAside(leftKey)} />;
  const name = active.name || tr("common.agent");
  const isAgentDriving = active.controller === "agent";
  const title = active.ask ? tr("screenControl.bannerAsk", name) : active.isKeptWaiting ? tr("screenControl.bannerKept", name) : tr(isAgentDriving ? "screenControl.bannerAgent" : "screenControl.bannerYou", name);
  // In full only when the person is needed; else the pill, which they may put away for this turn.
  const isNeeded = isTurnNeeded || Boolean(error && !isPlanShown);
  const turn = turnOf(active);
  const fold = () => { setOpenTurn(""); setError(""); };
  const isOpen = isNeeded || (openTurn === turn && !isPlanShown);
  const giveOrTake = () => setController(isAgentDriving ? "user" : "agent");
  // Only what waits for the person stays a card over a phone's view; the rest is one small sign in its header.
  if (isPhone && !isTurnNeeded) {
    const isSheetOpen = openTurn === turn;
    return (
      <>
        {/* A demand that comes while the sheet is open stays in sight, above it. */}
        <div className={isSheetOpen ? "nyds-over-sheet" : undefined}>{card}{confirmCard}</div>
        <PhoneScreenSign active={active} title={title} isOpen={isSheetOpen} onOpen={() => setOpenTurn(turn)} />
        {isSheetOpen && <PhoneScreenSheet api={api} active={active} title={title} error={error} isBusy={isBusy} onClose={fold} onWatch={() => { fold(); onOpen(active.sessionId); }} onStop={stop} onStopAction={stopAction} onMode={setMode} onControl={giveOrTake} onUnattended={reload} />}
      </>
    );
  }
  const stopButton = <button type="button" className="ny-btn ny-btn--danger" disabled={isBusy} title={tr("screenControl.stopHint", stopKeyName())} onClick={stop} data-testid="screen-control-banner-stop">{tr("screenControl.stop")}</button>;
  if (!isOpen) {
    if (holder.turn === turn && holder.isHidden) return card || confirmCard || null;
    return (
      <>
        {card}
        {confirmCard}
        <aside className={`nyds-pill${isAgentDriving ? " is-agent" : ""}${active.unattended ? " is-unattended" : ""}`} role="status" data-testid="screen-control-pill" data-controller={active.controller} {...swipeAway(() => setScreenSignHidden(true))}>
          <button type="button" className="nyds-pill-open" aria-expanded="false" aria-label={title} title={title} onClick={() => setOpenTurn(turn)} data-testid="screen-control-pill-open">
            <AppIcon name="chevron-down" size={16} />
            <span className="nyds-banner-dot" aria-hidden="true" />
            <span className="nyds-pill-name">{name}</span>
            {active.unattended && <span className="nyds-pill-mode">{tr("screenControl.unattended.short")}</span>}
          </button>
          {active.pendingStop && <StopActionButton isBusy={isBusy} onStop={stopAction} />}
          <button type="button" className="ny-btn ny-btn--danger nyds-pill-icon" disabled={isBusy} aria-label={tr("screenControl.stop")} title={tr("screenControl.stopHint", stopKeyName())} onClick={stop} data-testid="screen-control-banner-stop"><AppIcon name="stop" size={14} /></button>
          <button type="button" className="ny-btn nyds-pill-icon nyds-pill-hide" aria-label={tr("screenControl.hide")} title={tr("screenControl.hide")} onClick={() => setScreenSignHidden(true)} data-testid="screen-control-pill-hide"><AppIcon name="close" size={14} /></button>
        </aside>
      </>
    );
  }
  if (!isNeeded) return <>{card}<BannerStrip active={active} name={name} title={title} isBusy={isBusy} onFold={fold} onWatch={() => onOpen(active.sessionId)} onStop={stop} onStopAction={stopAction} onMode={setMode} onControl={giveOrTake} onUnattended={reload} /></>;
  return (
    <>
    {card}
    <aside className={`nyds-banner${isAgentDriving ? " is-agent" : ""}${active.unattended ? " is-unattended" : ""}`} role="status" data-testid="screen-control-banner" data-controller={active.controller}>
      {!isTurnNeeded && <FoldButton onFold={fold} />}
      <span className="nyds-banner-dot" aria-hidden="true" />
      <span className="nyds-banner-text">
        <strong>{title}</strong>
        {(error || active.ask) && <small className={error ? "is-error" : ""}>{error || active.ask.reason}</small>}
        {!error && isAgentDriving && <small data-testid="screen-control-next">{supervisionLine(active)}</small>}
      </span>
      {active.pendingStop && <StopActionButton isBusy={isBusy} onStop={stopAction} />}
      <ModeSelect mode={active.mode} agent={{ sessionId: active.sessionId, name: active.name, onDone: reload }} isBusy={isBusy} onChange={setMode} />
      <button type="button" className={`ny-btn${active.ask ? " ny-btn--primary" : ""}`} onClick={() => onOpen(active.sessionId)} data-testid="screen-control-banner-open"><AppIcon name="eye" size={14} /><span>{tr("screenControl.watch")}</span></button>
      {stopButton}
      {!active.ask && <button type="button" className={`ny-btn${isAgentDriving ? " ny-btn--primary" : ""}`} disabled={isBusy} aria-busy={isBusy} onClick={giveOrTake} data-testid="screen-control-banner-control">{tr(isAgentDriving ? "screenControl.takeBack" : "screenControl.giveBack")}</button>}
    </aside>
    </>
  );
}
