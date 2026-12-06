// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./core-agent.css";

// The core Noyau agent drives the whole platform: after a long silence, offer what only it can do.
export const CORE_IDLE_MS = 6 * 60 * 60_000;
// A member's personal core agent cannot touch the Noyau code: plugins and modules stay with the admin core.
const STARTERS = [
  { id: "plugin", icon: "sparkle", label: "core.startPlugin", prompt: "core.promptPlugin", admin: true },
  { id: "module", icon: "grid", label: "core.startModule", prompt: "core.promptModule", admin: true },
  { id: "agents", icon: "robot", label: "core.startAgents", prompt: "core.promptAgents" },
  { id: "tour", icon: "help", label: "core.startTour", prompt: "core.promptTour" },
];

export function shouldOfferCoreStarters({ session, lastAt = 0, now = Date.now(), draft = "", busy = false }) {
  if (!session?.core || busy || String(draft).trim()) return false;
  return !lastAt || now - lastAt > CORE_IDLE_MS;
}

export function CoreAgentStarters({ onPick, personal = false }) {
  return <div className="core-starters" role="group" aria-label={tr("core.startersLabel")}>
    <div className="core-starters-head">
      <span className="core-starters-mark" aria-hidden="true"><AppIcon name="sparkle" size={14} /></span>
      <span><strong>{tr("core.startersTitle")}</strong><small>{tr("core.startersHint")}</small></span>
    </div>
    <div className="core-starters-list">
      {STARTERS.filter((item) => !personal || !item.admin).map((item) => <button type="button" key={item.id} data-starter={item.id} onClick={() => onPick(tr(item.prompt))}>
        <AppIcon name={item.icon} size={14} /><span>{tr(item.label)}</span>
      </button>)}
    </div>
  </div>;
}
