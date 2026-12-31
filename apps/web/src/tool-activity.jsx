// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AnsiText } from "./ansi-text.jsx";
import { AppIcon } from "./app-icon.jsx";
import { openDiff } from "./open-diff.js";
import { LOCALE, tr, trCount, trKey } from "./i18n.js";
import { usePersona } from "./use-persona.js";
import { messageTime } from "../../../packages/shared/message-time.js";
import { DISPLAY_LEVELS, summarizeGroup } from "../../../packages/shared/tool-feed.js";
import "./tool-activity.css";

const LEVEL_KEY = "noyau:conversation-level";
const LEVEL_LABELS = { all: trKey("common.allEverything"), failed: trKey("api.hideSuccessful"), zen: trKey("api.zen") };
const LEVEL_HINTS = {
  all: trKey("misc.showEveryCommandReadEdit"),
  failed: trKey("misc.showOnlyRunningFailedTools"),
  zen: trKey("misc.showOnlyRequestsFinalReplies"),
};
const KIND_ICONS = { command: "terminal", edit: "edit", write: "file", read: "file", search: "search", web: "external", browser: "external", google: "cloud", agent: "robot", mcp: "code", todo: "list", other: "code" };
const KIND_COUNTS = {
  command: ["{0} command", "{0} commands"],
  edit: ["{0} file changed", "{0} files changed"],
  read: ["{0} read", "{0} reads"],
  search: ["{0} search", "{0} searches"],
  web: ["{0} web search", "{0} web searches"],
  browser: ["{0} browser action", "{0} browser actions"],
  google: ["{0} Google action", "{0} Google actions"],
  agent: ["{0} subagent", "{0} subagents"],
  mcp: ["{0} external tool", "{0} external tools"],
  todo: ["{0} task list", "{0} task lists"],
  other: ["{0} other tool", "{0} other tools"],
};

export const summaryParts = (summary) => summary.parts.map((part) => tr(KIND_COUNTS[part.kind]?.[part.count > 1 ? 1 : 0] || "{0} tools", part.count));

// Display level specific to each device (a phone can stay on Zen, the computer on All).
export function useDisplayLevel() {
  const [level, setLevel] = useState(() => { try { const saved = localStorage.getItem(LEVEL_KEY); return DISPLAY_LEVELS.includes(saved) ? saved : "all"; } catch { return "all"; } });
  const change = (next) => { setLevel(next); try { localStorage.setItem(LEVEL_KEY, next); } catch { /* storage unavailable: session-only setting */ } };
  return [level, change];
}

export function DisplayLevelPicker({ level, onChange }) {
  return <div className="tool-level" role="radiogroup" aria-label={tr("tool.threadDetailLevel")}>
    {DISPLAY_LEVELS.map((value) => <button key={value} type="button" role="radio" aria-checked={level === value} className={level === value ? "on" : ""} title={tr(LEVEL_HINTS[value])} onClick={() => onChange(value)}>{tr(LEVEL_LABELS[value])}</button>)}
  </div>;
}

// The time spent waiting for a permission is the reader's, not the command's.
const startOf = (call) => call.startedAt || call.at;

function duration(call) {
  if (!call.at || !call.endedAt) return "";
  const seconds = Math.max(0, Math.round((call.endedAt - startOf(call)) / 1000));
  if (seconds < 1) return "";
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60 ? `${seconds % 60} s` : ""}`.trim();
}

const isActive = (call) => call.status === "running" || call.status === "background";

// Link lost: nothing turns and no clock runs, since nobody knows whether the call still does.
function StatusMark({ call, lostSinceMs, isWaiting }) {
  if (isActive(call) && lostSinceMs) return <span className="tool-status lost"><AppIcon name="cloud-off" size={12}/><span className="tool-sr">{tr("tool.linkLost")}</span></span>;
  if (isWaiting) return <span className="tool-status waiting">{tr("tool.waitingYou")}</span>;
  if (call.status === "running") return <span className="tool-status running" title={tr("common.progress")}><RunClock since={startOf(call)}/><i aria-hidden="true"/><span className="tool-sr">{tr("common.progress")}</span></span>;
  if (call.status === "background") return <span className="tool-status background">{!call.isQuiet && <RunClock since={startOf(call)}/>}{tr("tool.background")}</span>;
  if (call.status === "interrupted") return <span className="tool-status error">{tr("tool.interrupted")}</span>;
  if (call.status === "error") return <span className="tool-status error">{call.exitCode !== null && call.exitCode !== undefined ? tr("tool.failedCode", call.exitCode) : tr("common.failed")}</span>;
  return <span className="tool-status ok" title={call.exitCode !== null && call.exitCode !== undefined ? tr("tool.doneCode", call.exitCode) : tr("common.done")}>{duration(call)}</span>;
}

// One line under a command that lasts: what it is for, then the last thing it said. The line stays once the command has
// ended, so the thread does not move under the reader.
function RunLine({ call, lostSinceMs }) {
  if (isActive(call) && lostSinceMs) return <p className="tool-run-line is-lost" role="status">{tr("tool.linkLostSince", messageTime(lostSinceMs, LOCALE))}</p>;
  const said = isActive(call) ? call.line : call.preview || call.line;
  const news = call.isQuiet ? tr("tool.noNews") : said || (isActive(call) ? tr(call.status === "background" ? "tool.waitingBackground" : "tool.noOutputYet") : tr("tool.noOutput"));
  return <p className="tool-run-line" title={[call.detail, news].filter(Boolean).join("\n")}>{call.detail && <span className="tool-run-purpose">{call.detail}</span>}<span className={said && !call.isQuiet ? "tool-run-said" : "tool-run-none"}>{news}</span></p>;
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

function ToolRow({ call, api, sessionId, live, lostSinceMs, isWaiting }) {
  const hasRun = useRef(false);
  if (call.kind === "command" && isActive(call)) hasRun.current = true;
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
        <StatusMark call={call} lostSinceMs={lostSinceMs} isWaiting={isWaiting}/>
      </button>
      {call.hasDiff && <button type="button" className={`tool-diff-btn${showDiff ? " on" : ""}`} onClick={toggleDiff}>{showDiff ? tr("tool.hideDiff") : tr("tool.viewDiff")}</button>}
      {changes.length > 0 && <button type="button" className="tool-diff-btn tool-open-git-btn" aria-label={tr("tool.openGitPanel")} title={tr("tool.openGitPanel")} onClick={(event) => { event.stopPropagation(); openDiff(sessionId, { path: changes[0].path }); }}><AppIcon name="external" size={12}/></button>}
    </div>
    {call.steps?.length > 0 && <ul className="tool-steps">{call.steps.map((step, index) => <li key={index}><AppIcon name={KIND_ICONS[step.kind] || "code"} size={11}/><code>{step.title}</code></li>)}</ul>}
    {hasRun.current && <RunLine call={call} lostSinceMs={lostSinceMs}/>}
    {open && <div className="tool-detail">
      {call.status === "running" && live && !lostSinceMs && <pre className="tool-live" aria-label={tr("tool.liveOutput")}><AnsiText text={live}/></pre>}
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
  return <span className="tool-clock" role="timer">{total >= 3600 ? `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}` : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`}</span>;
}

// Raw engine tool names shown to developers, made readable (Codex and MCP names included).
const ENGINE_NAMES = { exec_command: "Bash", shell: "Bash", write_stdin: "Bash", apply_patch: "Edit", view_image: "Read", web__run: "WebSearch", web_search: "WebSearch" };
const KIND_CHIPS = { command: "tool.chip.command", edit: "tool.chip.edit", write: "tool.chip.edit", read: "tool.chip.read", search: "tool.chip.search", web: "tool.chip.web", browser: "tool.chip.browser", google: "tool.chip.google", agent: "tool.chip.agent", mcp: "tool.chip.mcp", todo: "tool.chip.todo", other: "tool.chip.other" };

export function chipLabel(call, technical) {
  if (!technical) return tr(KIND_CHIPS[call.kind] || "tool.chip.other");
  const name = String(call.name || "");
  if (ENGINE_NAMES[name]) return ENGINE_NAMES[name];
  if (name.startsWith("mcp__")) return name.split("__").pop() || name;
  return name || tr(KIND_CHIPS[call.kind] || "tool.chip.other");
}

// One chip per tool, in first-use order: "Read ✓ ×3", "Edit ✓", "Bash ✕".
export function toolChips(calls, technical, waitingId = null) {
  const chips = new Map();
  for (const call of calls) {
    const label = chipLabel(call, technical);
    const chip = chips.get(label) || { label, kind: call.kind, count: 0, failed: 0, running: 0, background: 0, waiting: 0 };
    chip.count += 1;
    if (call.status === "error" || call.status === "interrupted") chip.failed += 1;
    if (call.id === waitingId) chip.waiting += 1;
    else if (call.status === "running") chip.running += 1;
    if (call.status === "background") chip.background += 1;
    chips.set(label, chip);
  }
  return [...chips.values()];
}

function ChipMark({ chip, isLost }) {
  if (isLost && (chip.running || chip.background || chip.waiting)) return <AppIcon name="cloud-off" size={11} />;
  if (chip.waiting) return <AppIcon name="bell" size={11} />;
  if (chip.background && !chip.running) return <AppIcon name="clock" size={11} />;
  if (chip.running) return <i className="tool-chip-spin" aria-hidden="true" />;
  return <AppIcon name={chip.failed ? "close" : "check"} size={11} />;
}

// Group of consecutive calls: one row of tool chips, expandable into the detailed rows.
export function ToolGroup({ calls, api, sessionId, live, chatId, expanded, lostSinceMs = null, waitingId = null }) {
  const { technical } = usePersona();
  const summary = summarizeGroup(calls);
  const [openState, setOpen] = useState(() => summary.running > 0 || (summary.failed > 0 && calls.length <= 6));
  const open = expanded ?? openState;
  const last = calls[calls.length - 1];
  // Collapsed, the group still shows the running call.
  const waiting = calls.find((call) => call.id === waitingId && call.status === "running") || null;
  const active = waiting || calls.filter((call) => call.status === "running").slice(-1)[0] || calls.filter((call) => call.status === "background").slice(-1)[0];
  // It keeps its place once ended, until another one runs: a row that vanishes would move the whole thread.
  const kept = useRef(null);
  if (active) kept.current = active.id;
  const shown = open ? calls : calls.filter((call) => call.id === kept.current);
  const running = [...calls].reverse().find((call) => call.status === "running" && call !== waiting);
  const added = calls.reduce((sum, call) => sum + (call.changes || []).reduce((total, item) => total + (item.added || 0), 0), 0);
  const removed = calls.reduce((sum, call) => sum + (call.changes || []).reduce((total, item) => total + (item.removed || 0), 0), 0);
  const chips = toolChips(calls, technical, waiting?.id);
  const label = summaryParts(summary).join(" · ");
  return <section className={`tool-group${summary.failed ? " has-error" : ""}${summary.running ? " is-running" : ""}`} data-chat-id={chatId} aria-label={tr("tool.agentActivity")}>
    <button type="button" className="tool-group-head" aria-expanded={open} title={label} onClick={() => setOpen((value) => !value)}>
      <span className="tool-summary tool-sr">{label}{summary.failed > 0 ? ` · ${tr(summary.failed > 1 ? "{0} failures" : "{0} failure", summary.failed)}` : ""}</span>
      <span className="tool-chips" aria-hidden="true">
        {chips.map((chip) => <span key={chip.label} className={`tool-chip${chip.waiting ? " waiting" : chip.failed ? " error" : chip.running ? " running" : " ok"}`}>
          <AppIcon name={KIND_ICONS[chip.kind] || "code"} size={12}/>
          <span className="tool-chip-label">{chip.label}</span>
          {chip.count > 1 && <small>×{chip.count}</small>}
          <ChipMark chip={chip} isLost={Boolean(lostSinceMs)}/>
        </span>)}
        {(added > 0 || removed > 0) && <span className="tool-chip tool-group-delta">{added > 0 && <b className="add">+{added}</b>}{removed > 0 && <b className="del">−{removed}</b>}</span>}
        {running && !lostSinceMs && <span className="tool-chip tool-group-clock"><RunClock since={startOf(running)}/></span>}
        {summary.background > 0 && <span className="tool-chip tool-group-background">{trCount(summary.background, "tool.backgroundOne", "tool.backgroundMany")}</span>}
      </span>
      {!open && !summary.running && last?.title && technical && <span className="tool-last">{last.title}</span>}
      <span className="tool-group-chevron" aria-hidden="true"><AppIcon name={open ? "chevron-up" : "chevron-down"} size={14}/></span>
    </button>
    {shown.length > 0 && <ul className="tool-rows">{shown.map((call) => <ToolRow key={call.id} call={call} api={api} sessionId={sessionId} live={call === last ? live : ""} lostSinceMs={lostSinceMs} isWaiting={call === waiting}/>)}</ul>}
  </section>;
}
