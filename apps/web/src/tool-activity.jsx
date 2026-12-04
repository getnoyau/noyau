// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AnsiText } from "./ansi-text.jsx";
import { AppIcon } from "./app-icon.jsx";
import { openDiff } from "./open-diff.js";
import { tr } from "./i18n.js";
import { DISPLAY_LEVELS, summarizeGroup } from "../../../packages/shared/tool-feed.js";
import "./tool-activity.css";

const LEVEL_KEY = "noyau:conversation-level";
const LEVEL_LABELS = { all: "common.allEverything", failed: "Hide successful", zen: "Zen" };
const LEVEL_HINTS = {
  all: "Show every command, read and edit by the agent",
  failed: "Show only running or failed tools",
  zen: "Show only your requests and final replies",
};
const KIND_ICONS = { command: "terminal", edit: "edit", write: "file", read: "file", search: "search", web: "external", browser: "external", agent: "robot", mcp: "code", todo: "list", other: "code" };
const KIND_COUNTS = {
  command: ["{0} command", "{0} commands"],
  edit: ["{0} file changed", "{0} files changed"],
  read: ["{0} read", "{0} reads"],
  search: ["{0} search", "{0} searches"],
  web: ["{0} web search", "{0} web searches"],
  browser: ["{0} browser action", "{0} browser actions"],
  agent: ["{0} subagent", "{0} subagents"],
  mcp: ["{0} external tool", "{0} external tools"],
  todo: ["{0} task list", "{0} task lists"],
  other: ["{0} other tool", "{0} other tools"],
};

export const summaryParts = (summary) => summary.parts.map((part) => tr(KIND_COUNTS[part.kind]?.[part.count > 1 ? 1 : 0] || "{0} tools", part.count));

// Niveau d'affichage propre à chaque appareil (un téléphone peut rester en Zen, l'ordinateur en Tout).
export function useDisplayLevel() {
  const [level, setLevel] = useState(() => { try { const saved = localStorage.getItem(LEVEL_KEY); return DISPLAY_LEVELS.includes(saved) ? saved : "all"; } catch { return "all"; } });
  const change = (next) => { setLevel(next); try { localStorage.setItem(LEVEL_KEY, next); } catch { /* stockage indisponible : réglage de la session */ } };
  return [level, change];
}

export function DisplayLevelPicker({ level, onChange }) {
  return <div className="tool-level" role="radiogroup" aria-label={tr("tool.threadDetailLevel")}>
    {DISPLAY_LEVELS.map((value) => <button key={value} type="button" role="radio" aria-checked={level === value} className={level === value ? "on" : ""} title={tr(LEVEL_HINTS[value])} onClick={() => onChange(value)}>{tr(LEVEL_LABELS[value])}</button>)}
  </div>;
}

function duration(call) {
  if (!call.at || !call.endedAt) return "";
  const seconds = Math.max(0, Math.round((call.endedAt - call.at) / 1000));
  if (seconds < 1) return "";
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60 ? `${seconds % 60} s` : ""}`.trim();
}

function StatusMark({ call }) {
  if (call.status === "running") return <span className="tool-status running" title={tr("common.progress")}><i aria-hidden="true"/><span className="tool-sr">{tr("common.progress")}</span></span>;
  if (call.status === "background") return <span className="tool-status background">{tr("tool.background")}</span>;
  if (call.status === "interrupted") return <span className="tool-status error">{tr("tool.interrupted")}</span>;
  if (call.status === "error") return <span className="tool-status error">{call.exitCode !== null && call.exitCode !== undefined ? tr("tool.failedCode", call.exitCode) : tr("common.failed")}</span>;
  return <span className="tool-status ok" title={call.exitCode !== null && call.exitCode !== undefined ? tr("tool.doneCode", call.exitCode) : tr("common.done")}>{duration(call)}</span>;
}

export function DiffView({ diffs, sessionId }) {
  return <div className="tool-diff">
    {diffs.map((diff, index) => <figure key={`${diff.path}-${index}`}>
      <figcaption>{sessionId ? <button type="button" className="tool-open-git" title={tr("tool.openGitPanel")} onClick={() => openDiff(sessionId, { path: diff.path })}>{diff.path}</button> : diff.path}</figcaption>
      <pre>{diff.lines.map((line, row) => <span key={row} className={line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : ""}>{line}{"\n"}</span>)}</pre>
      {diff.truncated && <small>{tr("tool.diffTruncated")}</small>}
    </figure>)}
  </div>;
}

function ToolRow({ call, api, sessionId, live }) {
  const [open, setOpen] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState("");
  const loaded = useRef("");
  const version = `${call.id}|${call.status}|${call.endedAt || ""}`;
  useEffect(() => {
    if (!open || loaded.current === version) return undefined;
    let alive = true;
    loaded.current = version;
    api(`/api/sessions/${encodeURIComponent(sessionId)}/tool-call/${encodeURIComponent(call.id)}`)
      .then((result) => { if (alive) { setDetail(result); setFailed(""); } })
      .catch(() => { if (alive) { setFailed(tr("tool.detailsUnavailable")); loaded.current = ""; } });
    return () => { alive = false; };
  }, [open, version, api, sessionId, call.id]);
  const toggleDiff = (event) => { event.stopPropagation(); setOpen(true); setShowDiff((value) => !value); };
  const changes = call.changes || [];
  return <li className={`tool-row ${call.status}`}>
    <div className="tool-row-head">
      <button type="button" className="tool-row-main" aria-expanded={open} onClick={() => setOpen((value) => !value)} title={call.detail || call.title}>
        <AppIcon name={KIND_ICONS[call.kind] || "code"} size={13}/>
        <span className="tool-title">{call.kind === "command" ? <code>{call.title}</code> : call.title}</span>
        {changes.length > 0 && <span className="tool-changes">{changes.reduce((sum, item) => sum + item.added, 0) > 0 && <b className="add">+{changes.reduce((sum, item) => sum + item.added, 0)}</b>}{changes.reduce((sum, item) => sum + item.removed, 0) > 0 && <b className="del">−{changes.reduce((sum, item) => sum + item.removed, 0)}</b>}</span>}
        <StatusMark call={call}/>
      </button>
      {call.hasDiff && <button type="button" className={`tool-diff-btn${showDiff ? " on" : ""}`} onClick={toggleDiff}>{showDiff ? tr("tool.hideDiff") : tr("tool.viewDiff")}</button>}
      {changes.length > 0 && <button type="button" className="tool-diff-btn tool-open-git-btn" aria-label={tr("tool.openGitPanel")} title={tr("tool.openGitPanel")} onClick={(event) => { event.stopPropagation(); openDiff(sessionId, { path: changes[0].path }); }}><AppIcon name="external" size={12}/></button>}
    </div>
    {call.steps?.length > 0 && <ul className="tool-steps">{call.steps.map((step, index) => <li key={index}><AppIcon name={KIND_ICONS[step.kind] || "code"} size={11}/><code>{step.title}</code></li>)}</ul>}
    {call.status === "running" && live && <pre className="tool-live" aria-label={tr("tool.liveOutput")}><AnsiText text={live}/></pre>}
    {open && <div className="tool-detail">
      {failed && <p className="tool-error">{failed}</p>}
      {!detail && !failed && <p className="tool-muted">{tr("common.loading")}</p>}
      {detail && <>
        {detail.command ? <pre className="tool-input"><span aria-hidden="true">$ </span>{detail.command}</pre> : detail.input && detail.input !== "{}" && <details className="tool-input-raw"><summary>{tr("common.enterTranslatedKeyName")}</summary><pre>{detail.input}</pre></details>}
        {detail.detail && detail.kind !== "command" && !(showDiff && detail.diffs?.length) && <p className="tool-path">{detail.detail}</p>}
        {showDiff && detail.diffs?.length > 0 && <DiffView diffs={detail.diffs} sessionId={sessionId}/>}
        {detail.output ? <pre className={`tool-output${detail.status === "error" ? " error" : ""}`}><AnsiText text={detail.output}/></pre> : detail.status !== "running" && !detail.diffs?.length && <p className="tool-muted">{tr("tool.noOutput")}</p>}
        {detail.exitCode !== null && detail.exitCode !== undefined && detail.status !== "error" && <p className="tool-muted">{tr("tool.exitCode", detail.exitCode)}</p>}
      </>}
    </div>}
  </li>;
}

// Live mm:ss of the running call, shown on the phone tool card.
function RunClock({ since }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const start = typeof since === "number" ? since : Date.parse(since || "");
  if (!start) return null;
  const total = Math.max(0, Math.floor((now - start) / 1000));
  const pad = (value) => String(value).padStart(2, "0");
  return <span className="tool-group-clock" role="timer">{total >= 3600 ? `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}` : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`}</span>;
}

// Groupe d'appels consécutifs : une ligne de résumé, dépliable.
export function ToolGroup({ calls, api, sessionId, live, chatId, expanded }) {
  const summary = summarizeGroup(calls);
  const [openState, setOpen] = useState(() => summary.running > 0 || (summary.failed > 0 && calls.length <= 6));
  const open = expanded ?? openState;
  const last = calls[calls.length - 1];
  // Replié, le groupe montre quand même l'appel en cours.
  const shown = open ? calls : calls.filter((call) => call.status === "running").slice(-1);
  const running = [...calls].reverse().find((call) => call.status === "running");
  const added = calls.reduce((sum, call) => sum + (call.changes || []).reduce((total, item) => total + (item.added || 0), 0), 0);
  const removed = calls.reduce((sum, call) => sum + (call.changes || []).reduce((total, item) => total + (item.removed || 0), 0), 0);
  const onlyEdits = calls.every((call) => call.kind === "edit" || call.kind === "write");
  return <section className={`tool-group${summary.failed ? " has-error" : ""}${summary.running ? " is-running" : ""}`} data-chat-id={chatId} aria-label={tr("tool.agentActivity")}>
    <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className="tool-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
      <span className="tool-group-icon" aria-hidden="true"><AppIcon name={running ? "terminal" : onlyEdits ? "file" : KIND_ICONS[calls[0]?.kind] || "code"} size={16}/></span>
      <span className="tool-summary">{summaryParts(summary).join(" · ")}</span>
      {(added > 0 || removed > 0) && <span className="tool-group-delta">{added > 0 && <b className="add">+{added}</b>}{removed > 0 && <b className="del">−{removed}</b>}</span>}
      {running && <RunClock since={running.at}/>}
      {summary.failed > 0 && <span className="tool-status error">{tr(summary.failed > 1 ? "{0} failures" : "{0} failure", summary.failed)}</span>}
      {summary.running > 0 && <span className="tool-status running"><i aria-hidden="true"/></span>}
      {!open && !summary.running && last?.title && <span className="tool-last">{last.title}</span>}
      <span className="tool-group-chevron" aria-hidden="true"><AppIcon name={open ? "chevron-up" : "chevron-down"} size={16}/></span>
    </button>
    {shown.length > 0 && <ul className="tool-rows">{shown.map((call) => <ToolRow key={call.id} call={call} api={api} sessionId={sessionId} live={call === last ? live : ""}/>)}</ul>}
  </section>;
}
