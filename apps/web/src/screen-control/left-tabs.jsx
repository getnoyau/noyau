// SPDX-License-Identifier: AGPL-3.0-only
// The browser tabs agents left: those that would not close, with a button to try again, and those kept for the person.
import React, { useState } from "react";
import { tr, trCount } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { publishComputer, useComputer } from "./setup-store.js";

const WHY = { leavePage: "screenControl.leftTabs.asksToStay", filled: "screenControl.leftTabs.hasText", typed: "screenControl.leftTabs.hasText", used: "screenControl.leftTabs.used" };
const whyOf = (item) => tr(WHY[item.why] || "screenControl.leftTabs.unread");

export function useCloseLeftTabs(api) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const computer = useComputer();
  const close = async () => {
    setIsBusy(true);
    setError("");
    try {
      const { leftTabs } = await api("/api/screen-control/left-tabs/close", { method: "POST" });
      publishComputer({ ...computer, leftTabs });
      return leftTabs;
    } catch (failure) {
      setError(failure.message);
      return null;
    } finally {
      setIsBusy(false);
    }
  };
  return { isBusy, error, close };
}

// Settings: every one of them, with its agent, its site and why it is still there.
export function LeftTabs({ api, leftTabs, onChange }) {
  const { isBusy, error, close } = useCloseLeftTabs(api);
  if (!leftTabs || (!leftTabs.count && !leftTabs.kept.length)) return null;
  const lines = [...leftTabs.stuck.map((item) => ({ ...item, text: whyOf(item) })), ...leftTabs.kept.map((item) => ({ ...item, text: item.why || tr("screenControl.leftTabs.keptForYou") }))];
  return (
    <article data-testid="computer-control-left-tabs">
      <div>
        <strong>{leftTabs.count ? trCount(leftTabs.count, "screenControl.leftTabs.one", "screenControl.leftTabs.many") : tr("screenControl.leftTabs.kept")}</strong>
        {error && <small className="error-text" role="alert">{error}</small>}
        <ul className="screen-off-agents">
          {lines.map((item, index) => <li key={`${item.sessionId}-${index}`}><span><b>{item.sites.join(", ") || tr("common.untitled")}</b><small>{`${item.name || tr("common.agent")} · ${item.text}`}</small></span></li>)}
        </ul>
      </div>
      {leftTabs.count > 0 && <Button busy={isBusy} onClick={async () => { const left = await close(); if (left) onChange(left); }}>{tr("screenControl.leftTabs.close")}</Button>}
    </article>
  );
}

// Over every view, once: closing fails silently nowhere.
export function LeftTabsCard({ api, leftTabs, onLater }) {
  const { isBusy, error, close } = useCloseLeftTabs(api);
  const title = trCount(leftTabs.count, "screenControl.leftTabs.one", "screenControl.leftTabs.many");
  return (
    <aside className="nyds-banner nyds-request" role="status" aria-label={title} data-testid="screen-left-tabs">
      <span className="nyds-banner-text"><strong>{title}</strong><small className={error ? "is-error" : ""}>{error || whyOf(leftTabs.stuck[0])}</small></span>
      <button type="button" className="ny-btn" disabled={isBusy} onClick={onLater}>{tr("computerSetup.later")}</button>
      <button type="button" className="ny-btn ny-btn--primary" disabled={isBusy} aria-busy={isBusy} onClick={close} data-testid="screen-left-tabs-close">{tr("screenControl.leftTabs.close")}</button>
    </aside>
  );
}
