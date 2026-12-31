// SPDX-License-Identifier: AGPL-3.0-only
// The opened sign of the agent on the screen, on one line. In a narrow window the mode and taking the screen back go in a menu; Stop never does.
import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { IconButton } from "../ui/icon-button.jsx";
import { useDismiss } from "../use-dismiss.js";
import { useMediaQuery } from "../use-phone.js";
import { PlacedPill } from "./pill-slot.jsx";
import { stopKeyName } from "./stop-keys.js";
import { ModeSelect, StopActionButton, supervisionLine } from "./supervision.jsx";

const NARROW = "(max-width: 900px)";
const MENU_GAP_PX = 6;

export function FoldButton({ onFold }) {
  return <IconButton className="nyds-fold" label={tr("screenControl.fold")} aria-expanded="true" onClick={onFold} data-testid="screen-control-banner-fold"><AppIcon name="chevron-up" size={16} /></IconButton>;
}

function StripMenu({ status, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const anchor = useRef(null);
  const panel = useRef(null);
  useDismiss(isOpen, () => setIsOpen(false), anchor, panel);
  // Outside the strip: the header row that holds it on a phone would clip the menu.
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const measure = () => {
      const box = anchor.current.getBoundingClientRect();
      setPlace({ top: box.bottom + MENU_GAP_PX, right: Math.max(0, window.innerWidth - box.right) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [isOpen]);
  return (
    <span className="nyds-strip-more" ref={anchor}>
      <IconButton label={tr("screenControl.more")} aria-expanded={isOpen} aria-haspopup="dialog" onClick={() => setIsOpen((current) => !current)} data-testid="screen-control-banner-more"><AppIcon name="more" size={16} /></IconButton>
      {isOpen && createPortal(
        <div className="nyds-strip-menu" role="dialog" aria-label={tr("screenControl.more")} ref={panel} style={place || { visibility: "hidden" }} data-testid="screen-control-banner-menu">
          <p>{status}</p>
          {children}
        </div>,
        document.body,
      )}
    </span>
  );
}

export function BannerStrip({ active, name, title, isBusy, onFold, onWatch, onStop, onStopAction, onMode, onControl, onUnattended }) {
  const isNarrow = useMediaQuery(NARROW);
  const isAgentDriving = active.controller === "agent";
  const status = isAgentDriving ? supervisionLine(active) : title;
  const isActionPending = isAgentDriving && Boolean(active.pendingStop);
  const mode = <ModeSelect mode={active.mode} agent={{ sessionId: active.sessionId, name: active.name, onDone: onUnattended }} isBusy={isBusy} onChange={onMode} />;
  const control = <button type="button" className={`ny-btn${isAgentDriving ? "" : " ny-btn--primary"}`} disabled={isBusy} aria-busy={isBusy} onClick={onControl} data-testid="screen-control-banner-control">{tr(isAgentDriving ? "screenControl.takeBack" : "screenControl.giveBack")}</button>;
  return (
    <PlacedPill>
      <aside className={`nyds-banner nyds-strip${isAgentDriving ? " is-agent" : ""}${active.unattended ? " is-unattended" : ""}`} role="status" aria-label={title} data-testid="screen-control-banner" data-controller={active.controller}>
        <FoldButton onFold={onFold} />
        <span className="nyds-banner-dot" aria-hidden="true" />
        <span className={`nyds-banner-text${isActionPending ? " is-next" : ""}`} title={`${title}\n${status}`}>
          {/* The three seconds of an announced action: on a narrow line it matters more than the name. */}
          {!(isNarrow && isActionPending) && <strong>{isNarrow || isAgentDriving ? name : title}</strong>}
          {isAgentDriving && (!isNarrow || isActionPending) && <small data-testid="screen-control-next">{isNarrow ? active.pendingStop.label : status}</small>}
        </span>
        {active.pendingStop && (isNarrow
          ? <IconButton variant="danger" label={tr("screenControl.stopAction")} disabled={isBusy} onClick={onStopAction} data-testid="screen-control-stop-action"><AppIcon name="close" size={16} /></IconButton>
          : <StopActionButton isBusy={isBusy} onStop={onStopAction} />)}
        {!isNarrow && mode}
        <IconButton label={tr("screenControl.watch")} onClick={onWatch} data-testid="screen-control-banner-open"><AppIcon name="eye" size={16} /></IconButton>
        {!isNarrow && control}
        <button type="button" className="ny-btn ny-btn--danger nyds-strip-stop" disabled={isBusy} aria-label={tr("screenControl.stop")} title={tr("screenControl.stopHint", stopKeyName())} onClick={onStop} data-testid="screen-control-banner-stop"><AppIcon name="stop" size={14} /></button>
        {isNarrow && <StripMenu status={status}>{mode}{control}</StripMenu>}
      </aside>
    </PlacedPill>
  );
}
