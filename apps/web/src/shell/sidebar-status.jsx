// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId, useMemo, useState } from "react";
import { EngineLogo } from "../engine-logo.jsx";
import { tr, LOCALE } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { IconButton } from "../ui/icon-button.jsx";
import { AppIcon } from "../app-icon.jsx";
import { askText, dismissInboxItem } from "../inbox-model.js";
import { useQuotaState } from "../quota-store.js";
import { quotaTone } from "../quota-tone.js";
import { QuotaStatsDialog } from "../usage-dialogs.js";
import { compactRelativeTime } from "./relative-time.js";
import { engineQuotas } from "./sidebar-status-model.js";
import "./sidebar-status.css";

const UNITS = { now: tr("common.now"), minute: tr("common.min"), hour: tr("common.h"), day: tr("common.d") };
const ENGINE_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const ACTIONS = { prompt: "shell.answer", question: "shell.answer", plan: "shell.reviewPlan" };

// Bottom of the sidebar, and top of the phone menu: the latest agent waiting for an answer, then what is left on each engine.
export function SidebarStatus({ api, asks, onOpen, part = "all" }) {
  if (part === "ask") return <WaitingCard key={asks[0].sessionId} ask={asks[0]} count={asks.length} onOpen={onOpen} />;
  return <div className="nysb-status">
    {part === "all" && asks.length > 0 && <WaitingCard key={asks[0].sessionId} ask={asks[0]} count={asks.length} onOpen={onOpen} />}
    <QuotaGauge api={api} />
  </div>;
}

// One line, so the projects keep their room; a click unfolds the whole question.
function WaitingCard({ ask, count, onOpen }) {
  const [expanded, setExpanded] = useState(false);
  const textId = useId();
  const text = askText(ask);
  return <section className={`nysb-waiting${expanded ? " is-expanded" : ""}`} aria-label={tr("inbox.waitingForYou")} data-testid="sidebar-waiting">
    {expanded && <h4 className="nysb-title"><span>{tr("inbox.waitingForYou")}</span><b>{count}</b></h4>}
    <button type="button" className="nysb-ask" aria-expanded={expanded} aria-controls={expanded ? textId : undefined} title={expanded ? undefined : [ask.name, text].filter(Boolean).join(" · ")} onClick={() => setExpanded((value) => !value)}>
      <i className="ny-state-dot waiting" aria-hidden="true" />
      <strong>{ask.name}</strong>
      {expanded ? <time dateTime={ask.at || undefined}>{compactRelativeTime(ask.at, Date.now(), LOCALE, UNITS)}</time> : <span>{text}</span>}
    </button>
    {expanded && text && <p id={textId}>{text}</p>}
    <span className="nysb-actions">
      <Button variant="primary" size="sm" onClick={() => onOpen(ask.sessionId)} aria-label={`${tr(ACTIONS[ask.kind])}: ${ask.name}`}>{tr(ACTIONS[ask.kind])}</Button>
      {/* Clears this request from the card and the inbox; the agent's next request shows again. */}
      <IconButton size="sm" className="nysb-dismiss" label={`${tr("common.dismiss")}: ${ask.name}`} onClick={() => dismissInboxItem(ask)}><AppIcon name="close" size={14}/></IconButton>
    </span>
  </section>;
}

function QuotaGauge({ api }) {
  const { quotas, assistants } = useQuotaState();
  const [open, setOpen] = useState(false);
  const engines = useMemo(() => engineQuotas(quotas, assistants), [quotas, assistants]);
  if (!engines.length) return null;
  return <>
    <button type="button" className="nysb-quota" data-testid="sidebar-quota" aria-haspopup="dialog" title={tr("common.seeDetailedStats")} onClick={() => setOpen(true)}>
      <span className="nysb-title">{tr("shell.quotaLeft")}</span>
      {engines.map(({ id, percent }) => <span className={`nysb-engine is-${quotaTone(percent)}`} key={id}>
        <EngineLogo id={id} size={14} />
        <span className="nysb-engine-name">{ENGINE_NAMES[id]}</span>
        <i className="nysb-bar"><em style={{ width: `${percent}%` }} /></i>
        <b>{percent}%</b>
      </span>)}
    </button>
    {open && <QuotaStatsDialog api={api} onClose={() => setOpen(false)} />}
  </>;
}
