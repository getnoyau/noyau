// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { LOCALE, tr, trCount } from "./i18n.js";
import { markRead, openNotificationTarget, toastIcon, useFeed, usePushState, feedLoaded } from "./notification-center.jsx";
import { relativeDate } from "./relative-date.js";
import { usePersona } from "./use-persona.js";
import { AskedFrame, askedOf } from "./asked-frame.jsx";
import { describePrompt } from "../../../packages/shared/approval-card.js";
import { EVENT_TONE, SNOOZE_MS, TOAST_MS, approvalChoices, durationText, eventLabelKey, groupToasts, sessionIdOf, testsFact, toastEvent, turnDuration } from "./toast-model.js";
import "./notification-toasts.css";

const MAX_GROUPS = 3;
const FRESH_MS = 10 * 60_000;
const enc = encodeURIComponent;

// Branch and line totals of the agent's work, read once per toast.
function useChanges(api, sessionId, wanted) {
  const [changes, setChanges] = useState(null);
  useEffect(() => {
    if (!wanted || !sessionId) return undefined;
    let alive = true;
    api(`/api/sessions/${enc(sessionId)}/changes?summary=1`, { quiet: true }).then((value) => { if (alive && value?.repo) setChanges(value); }).catch(() => {});
    return () => { alive = false; };
  }, [api, sessionId, wanted]);
  return changes;
}

// The open permission menu, to approve or deny without opening the conversation.
function usePrompt(api, sessionId, wanted) {
  const [prompt, setPrompt] = useState(null);
  useEffect(() => {
    if (!wanted || !sessionId) return undefined;
    let alive = true;
    api(`/api/sessions/${enc(sessionId)}/prompt`, { quiet: true }).then((value) => { if (alive && value?.prompt) setPrompt(value.prompt); }).catch(() => {});
    return () => { alive = false; };
  }, [api, sessionId, wanted]);
  return prompt;
}

function Facts({ toast, changes, technical }) {
  const facts = [];
  if (toast.durationMs) facts.push(<span key="time" title={tr("toast.turnLength")}><AppIcon name="clock" size={12}/>{durationText(toast.durationMs, LOCALE)}</span>);
  if (technical && changes?.onBranch && changes.branch) facts.push(<span key="branch" className="nyx-fact-mono" title={tr("toast.branch")}><AppIcon name="branch" size={12}/><bdi>{changes.branch}</bdi></span>);
  if (changes?.files > 0) {
    facts.push(<span key="files" title={tr("toast.filesChanged")}>
      <AppIcon name="file" size={12}/>{technical ? trCount(changes.files, "toast.oneFile", "toast.files") : trCount(changes.files, "toast.oneFilePlain", "toast.filesPlain")}
      {technical && (changes.added > 0 || changes.removed > 0) && <><b className="nyx-added">+{changes.added}</b><b className="nyx-removed">−{changes.removed}</b></>}
    </span>);
  }
  const tests = toast.tests;
  if (tests) facts.push(<span key="tests" className={tests.passed ? "nyx-pass" : "nyx-fail"}><AppIcon name={tests.passed ? "check" : "alert"} size={12}/>{technical ? tr(tests.passed ? "toast.testsPassed" : "toast.testsFailed", tests.count) : tr(tests.passed ? "toast.testsPassedPlain" : "toast.testsFailedPlain")}</span>);
  return facts.length ? <div className="nyx-facts">{facts}</div> : null;
}

function ToastCard({ group, session, project, api, technical, renderProjectIcon, renderAgentIcon, onOpenAgent, onDrop, onSnooze }) {
  const toast = group.toasts[0];
  const { item } = toast;
  const event = toastEvent(item);
  const earlier = group.toasts.slice(1);
  const [expanded, setExpanded] = useState(false);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const input = useRef(null);
  const sessionId = group.sessionId;
  const canDrive = Boolean(session) && session.canDrive !== false;
  const changes = useChanges(api, sessionId, event === "done" && Boolean(session));
  const prompt = usePrompt(api, sessionId, event === "approval" && canDrive);
  const permission = useMemo(() => (prompt ? describePrompt(prompt) : null), [prompt]);
  const choices = useMemo(() => approvalChoices(permission), [permission]);
  const asked = choices ? askedOf(prompt, permission) : null;
  const readAll = () => { const ids = group.toasts.filter((entry) => !entry.local).map((entry) => entry.item.id); if (ids.length) markRead(api, ids); };
  const drop = () => onDrop(group.key);
  const open = (focusComposer = false) => {
    drop(); readAll();
    if (session && onOpenAgent) {
      onOpenAgent(session.id);
      if (focusComposer) setTimeout(() => document.querySelector('form[data-tour="composer"] textarea')?.focus(), 450);
    } else openNotificationTarget(item.url);
  };
  useEffect(() => { if (replying) input.current?.focus(); }, [replying]);
  const run = async (task) => {
    setBusy(true); setError("");
    try { await task(); setSent(true); readAll(); setTimeout(drop, 1200); }
    catch (failure) { setError(failure?.body?.error || failure?.message || tr("common.error")); }
    finally { setBusy(false); }
  };
  const reply = (submit) => {
    submit.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    void run(() => api(`/api/sessions/${enc(sessionId)}/message`, { method: "POST", body: JSON.stringify({ text: message, steer: true }) }));
  };
  const answer = (option) => run(() => api(`/api/sessions/${enc(sessionId)}/prompt-answer`, { method: "POST", body: JSON.stringify({ fingerprint: prompt.fingerprint, asked: prompt.asked?.key, option: option.index, labels: prompt.options.map((entry) => entry.label) }) }));
  const name = session?.name || item.title;
  const projectName = project?.name && project.name !== name ? project.name : session?.project?.name && session.project.name !== name ? session.project.name : null;
  const excerpt = item.target?.excerpt || (item.kind === "agent" && session ? "" : item.body);
  const engine = session?.assistant;
  const avatar = project && renderProjectIcon ? renderProjectIcon(project) : session && renderAgentIcon ? renderAgentIcon(session) : <span className="nyx-kind"><AppIcon name={toastIcon(item)} size={16}/></span>;
  const live = session?.agentStatus?.state || null;
  const held = replying || busy || Boolean(error) || expanded;
  const urgent = event === "approval" || event === "question";
  const label = tr(eventLabelKey(event, technical));
  const showReply = canDrive && (event === "question" || event === "done" || (event === "approval" && !choices));
  return (
    <div className={`nyx-stack${earlier.length ? " has-stack" : ""}${earlier.length > 1 ? " has-deep-stack" : ""}`} style={{ "--tone": EVENT_TONE[event] }}>
      <article className={`nyx-card is-${event}${held ? " is-held" : ""}`} data-event={event} role={urgent ? "alert" : "status"} aria-labelledby={titleId} aria-describedby={excerpt ? bodyId : undefined}
        onKeyDown={(keyEvent) => { if (keyEvent.key === "Escape" && !replying) { keyEvent.stopPropagation(); drop(); } }}>
        <span className="nyx-avatar" aria-hidden="true">
          {avatar}
          {project && engine && hasEngineLogo(engine) && <span className="nyx-engine"><EngineLogo id={engine} size={10}/></span>}
          {live && <i className="nyx-live" data-state={live} />}
        </span>
        <header className="nyx-head">
          <span className="nyx-who" id={titleId}>
            <b className="nyx-name">{name}</b>
            {projectName && <span className="nyx-project">{projectName}</span>}
            <span className="ny-sr-only">: {label}</span>
          </span>
          <span className="nyx-meta">
            <span className="nyx-label" aria-hidden="true"><i/>{label}</span>
            {toast.snoozed && <span className="nyx-again">{tr("toast.again")}</span>}
            <time dateTime={new Date(item.at).toISOString()}>{relativeDate(item.at)}</time>
          </span>
        </header>
        <button type="button" className="nyx-close" aria-label={tr("toast.dismiss")} title={tr("toast.dismiss")} onClick={drop}>
          <svg className="nyx-countdown" viewBox="0 0 36 36" aria-hidden="true"><circle key={item.id} cx="18" cy="18" r="16" pathLength="100" style={{ animationDuration: `${TOAST_MS[event] || TOAST_MS.default}ms` }} onAnimationEnd={drop}/></svg>
          <AppIcon name="close" size={14}/>
        </button>
        <div className="nyx-body">
          {excerpt && <p className="nyx-excerpt" id={bodyId}>{excerpt}</p>}
          {asked && !sent && <AskedFrame asked={asked}/>}
          <Facts toast={toast} changes={changes} technical={technical}/>
          {expanded && earlier.length > 0 && <ul className="nyx-earlier" aria-label={tr("toast.earlierFrom", name)}>
            {earlier.map((entry) => { const kind = toastEvent(entry.item); return <li key={entry.item.id} style={{ "--tone": EVENT_TONE[kind] }}><i aria-hidden="true"/><b>{tr(eventLabelKey(kind, technical))}</b><span>{entry.item.target?.excerpt || entry.item.body || ""}</span><time dateTime={new Date(entry.item.at).toISOString()}>{relativeDate(entry.item.at)}</time></li>; })}
          </ul>}
          {sent ? <p className="nyx-sent" role="status"><AppIcon name="check" size={14}/>{tr("toast.sent")}</p> : replying ? (
            <form className="nyx-reply" onSubmit={reply}>
              <input ref={input} value={text} maxLength={4000} disabled={busy} placeholder={tr("toast.replyTo", name)} aria-label={tr("toast.replyTo", name)}
                onChange={(change) => setText(change.target.value)} onKeyDown={(keyEvent) => { if (keyEvent.key === "Escape") { keyEvent.stopPropagation(); setReplying(false); } }}/>
              <button type="submit" className="nyx-btn nyx-btn-primary" disabled={busy || !text.trim()}><AppIcon name="chat" size={13}/>{tr("common.send")}</button>
            </form>
          ) : (
            <div className="nyx-actions">
              {event === "approval" && choices && <>
                {/* Known only in part: it is read in full in the conversation or the terminal before a yes. */}
                {!asked.isShortened && <button type="button" className="nyx-btn nyx-btn-primary" disabled={busy} title={choices.approve.label} onClick={() => answer(choices.approve)}><AppIcon name="check" size={13}/>{tr("toast.approve")}</button>}
                <button type="button" className="nyx-btn" disabled={busy} title={choices.deny.label} onClick={() => answer(choices.deny)}><AppIcon name="close" size={13}/>{tr("toast.deny")}</button>
              </>}
              {showReply && <button type="button" className={`nyx-btn${event === "question" || (event === "approval" && !choices) ? " nyx-btn-primary" : ""}`} onClick={() => setReplying(true)}><AppIcon name="chat" size={13}/>{tr("common.reply")}</button>}
              {(session || item.url) && <button type="button" className={`nyx-btn${showReply || choices ? "" : " nyx-btn-primary"}`} onClick={() => open(false)}>{tr("common.open")}</button>}
              <span className="nyx-spacer"/>
              {earlier.length > 0 && <button type="button" className="nyx-more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? tr("toast.hideEarlier") : tr("toast.earlier", earlier.length)}</button>}
              <button type="button" className="nyx-icon" aria-label={tr("toast.snooze")} title={tr("toast.snooze")} onClick={() => onSnooze(group)}><AppIcon name="clock" size={14}/></button>
            </div>
          )}
          {error && <p className="nyx-error" role="alert">{error}</p>}
        </div>
      </article>
    </div>
  );
}

// Toasts in the app: agent news from the feed when system push does not reach this device, and quota limits.
export function NotificationToasts({ api, sessions = [], projects = [], renderProjectIcon, renderAgentIcon, onOpenAgent }) {
  const data = useFeed(api);
  const { permission } = usePushState();
  const { technical } = usePersona();
  const seen = useRef(null);
  const workingSince = useRef(new Map());
  const states = useRef(new Map());
  const snoozes = useRef(new Set());
  const [toasts, setToasts] = useState([]);
  const sessionById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const add = useCallback((fresh) => setToasts((list) => {
    const known = new Set(list.map((entry) => entry.item.id));
    return [...fresh.filter((entry) => !known.has(entry.item.id)), ...list];
  }), []);
  const toastOf = useCallback((item, extra = {}) => {
    const sessionId = sessionIdOf(item);
    const since = sessionId ? workingSince.current.get(sessionId) : null;
    const done = toastEvent(item) === "done";
    return { item, sessionId, durationMs: done ? turnDuration(since, item.at) : null, tests: done ? testsFact(item.target?.excerpt || item.body) : null, ...extra };
  }, []);

  // Working since: remembered after the agent stops, to tell how long the turn took. A new limit raises a quota toast.
  useEffect(() => {
    const limits = [];
    for (const session of sessions) {
      const state = session.agentStatus?.state;
      const since = Date.parse(session.agentStatus?.since || "");
      if (state === "working" && Number.isFinite(since)) workingSince.current.set(session.id, since);
      const before = states.current.get(session.id);
      if (before && before !== state && (state === "limited" || state === "exhausted")) {
        const at = Date.now();
        limits.push(toastOf({ id: `quota-${session.id}-${at}`, kind: "quota", title: session.name, body: session.agentStatus?.detail || "", url: `/?session=${enc(session.id)}`, target: { kind: "session", id: session.id, state }, at }, { local: true }));
      }
      states.current.set(session.id, state);
    }
    if (limits.length) add(limits);
  }, [sessions, add, toastOf]);

  useEffect(() => {
    if (!feedLoaded()) return;
    if (seen.current === null) { seen.current = new Set(data.items.map((item) => item.id)); return; }
    const fresh = data.items.filter((item) => !item.readAt && !seen.current.has(item.id) && Date.now() - item.at < FRESH_MS);
    for (const item of data.items) seen.current.add(item.id);
    if (!fresh.length || permission === "active") return;
    add(fresh.map((item) => toastOf(item)));
  }, [data, permission, add, toastOf]);

  useEffect(() => () => { for (const timer of snoozes.current) clearTimeout(timer); }, []);
  const drop = useCallback((key) => setToasts((list) => list.filter((entry) => (entry.sessionId || entry.item.id) !== key)), []);
  const snooze = useCallback((group) => {
    drop(group.key);
    const timer = setTimeout(() => { snoozes.current.delete(timer); add([{ ...group.toasts[0], snoozed: true }]); }, SNOOZE_MS);
    snoozes.current.add(timer);
  }, [add, drop]);

  const groups = groupToasts(toasts);
  if (!groups.length) return null;
  const shown = groups.slice(0, MAX_GROUPS);
  const hidden = groups.length - shown.length;
  return (
    <section className="nyx-region" aria-label={tr("common.notifications")}>
      {shown.map((group) => {
        const session = group.sessionId ? sessionById.get(group.sessionId) || null : null;
        const project = session?.projectId ? projects.find((entry) => entry.id === session.projectId) || null : null;
        return <ToastCard key={group.key} group={group} session={session} project={project} api={api} technical={technical} renderProjectIcon={renderProjectIcon} renderAgentIcon={renderAgentIcon} onOpenAgent={onOpenAgent} onDrop={drop} onSnooze={snooze}/>;
      })}
      {(hidden > 0 || groups.length > 1) && <div className="nyx-footer">
        {hidden > 0 && <span>{tr("toast.moreHidden", hidden)}</span>}
        <button type="button" className="nyx-more" onClick={() => setToasts([])}>{tr("toast.dismissAll")}</button>
      </div>}
    </section>
  );
}
