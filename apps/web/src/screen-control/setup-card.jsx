// SPDX-License-Identifier: AGPL-3.0-only
// In the conversation of an agent that waits for the screen: what is missing and the way to give it.
import React from "react";
import { tr } from "../i18n.js";
import { NEED_KEYS } from "./setup-steps.js";
import { openComputerSetup, useComputer } from "./setup-store.js";
import "./screen-control.css";

export const waitingRequest = (computer, sessionId) => computer?.need && computer.requests?.find((request) => request.sessionId === sessionId) || null;

export function ComputerSetupCard({ name }) {
  const computer = useComputer();
  if (!computer?.need) return null;
  return (
    <aside className="computer-setup-card" data-testid="computer-setup-card">
      <strong>{tr("computerSetup.waiting.title", name || tr("common.agent"))}</strong>
      <small>{tr(NEED_KEYS[computer.need])}</small>
      <small className="computer-setup-phone">{tr("computerSetup.onTheComputer")}</small>
      <button type="button" className="ny-btn ny-btn--primary" onClick={openComputerSetup}>{tr("computerSetup.finish")}</button>
    </aside>
  );
}
