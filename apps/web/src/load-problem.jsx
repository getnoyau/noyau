// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./view-skeleton.css";
import { tr } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { Modal } from "./ui/modal.jsx";

const RETRY_MS = 8_000;
/** Past this, a load counts as stuck: a message takes the place of the loading state, and what arrives later still shows. */
export const STUCK_MS = 10_000;
const isTyping = () => Boolean(document.activeElement?.closest?.("input, textarea, select, [contenteditable=true]"));
const RETURN_EVENTS = ["online", "noyau:network-return", "noyau:reconnect-now"];

/** Calls `retry` when the connection comes back, and every 8 seconds until then: some cuts end without any event. */
export function useRetryOnReturn(retry) {
  useEffect(() => {
    const again = () => { if (!document.hidden) retry(); };
    const timer = setInterval(again, RETRY_MS);
    for (const name of RETURN_EVENTS) window.addEventListener(name, again);
    return () => { clearInterval(timer); for (const name of RETURN_EVENTS) window.removeEventListener(name, again); };
  }, [retry]);
}

/** True once `isWaiting` has lasted too long to keep showing a loading state. */
export function useIsStuck(isWaiting) {
  const [isStuck, setIsStuck] = useState(false);
  useEffect(() => {
    if (!isWaiting) return undefined;
    const timer = setTimeout(() => setIsStuck(true), STUCK_MS);
    return () => { clearTimeout(timer); setIsStuck(false); };
  }, [isWaiting]);
  return isStuck;
}

/** In place of what could not be downloaded, until it can: a page, a section, or a dialog when it has an `onClose`. */
export function LoadProblem({ onRetry, onClose }) {
  const [isTrying, setIsTrying] = useState(false);
  const isMounted = useRef(true);
  useEffect(() => { isMounted.current = true; return () => { isMounted.current = false; }; }, []);
  const retryQuietly = useCallback(() => { void onRetry({ mayReload: !isTyping() }); }, [onRetry]);
  useRetryOnReturn(retryQuietly);
  const retry = async () => {
    setIsTrying(true);
    await onRetry({ mayReload: true });
    if (isMounted.current) setIsTrying(false);
  };
  const message = <div className="view-load-error" role="alert">
    <span className="view-load-error-icon"><AppIcon name="refresh" size={22} /></span>
    <div className="view-load-error-text"><b>{tr("view.viewCouldNotLoad")}</b><p>{tr("view.opensWhenNoyauAnswers")}</p></div>
    <button type="button" className="ny-btn ny-btn--primary" onClick={retry} aria-busy={isTrying || undefined} disabled={isTrying}>{isTrying ? tr("offline.retryingLong") : tr("common.retry")}</button>
  </div>;
  return onClose ? <Modal label={tr("view.viewCouldNotLoad")} size="sm" onClose={onClose}>{message}</Modal> : message;
}

/** The same for a page or a card that can be closed: its message stays in the page. */
export const InlineLoadProblem = ({ onRetry }) => <LoadProblem onRetry={onRetry} />;
