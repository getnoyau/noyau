// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { tr, LOCALE } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { writeClipboard } from "../copy-text.js";
import { applyThreadAction, threadLane } from "../../../../packages/shared/thread-lanes.js";
import { parseSnooze, wakeLabel } from "../../../../packages/shared/snooze-time.js";
import { snoozeLabel } from "./snooze-label.js";
import { THREAD_MENU_EVENT, THREAD_ACTION_EVENT, THREAD_TOAST_EVENT, runThreadAction, setThreadSettings, useThreadSettings, threadReference, threadLink } from "./thread-actions.js";
import { projectManagerAction } from "../app/project-manager.js";
import { ThreadIcon } from "./thread-icons.jsx";

const ShareDialog = lazyPart(() => import("../share-dialog.jsx"));
export const SHARE_AGENT_EVENT = "noyau:share-agent";
const UNDO_MS = 5000;
const editable = (target) => target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], .xterm");

const LABELS = {
  pin: (n) => n > 1 ? tr("threads.threadsPinned", n) : tr("threads.threadPinned"),
  unpin: (n) => n > 1 ? tr("threads.threadsUnpinned", n) : tr("threads.threadUnpinned"),
  settle: (n) => n > 1 ? tr("threads.threadsSettled", n) : tr("threads.threadSettled"),
  unsettle: (n) => n > 1 ? tr("threads.threadsReopened", n) : tr("threads.threadReopened"),
  snooze: (n, action) => tr("threads.until", n > 1 ? tr("threads.threadsSnoozed", n) : tr("common.paused"), wakeLabel(action.until, Date.now(), LOCALE, { tomorrow: tr("common.tomorrow") })),
  wake: (n) => n > 1 ? tr("threads.threadsWoken", n) : tr("threads.threadWoken"),
  "auto-settle": (_n, action) => action.mode === "never" ? tr("threads.neverAutoSettled") : tr("threads.defaultAutoSettle"),
  rank: () => tr("threads.orderChanged"),
};
const UNDOABLE = ["pin", "unpin", "settle", "unsettle", "snooze", "wake", "auto-settle", "rank"];

// Single thread host: thread menu, (optimistic) actions, 5 s undo toast with Ctrl+Z, shortcuts.
export function ThreadsHost({ api, sessions, projects = [], interactions = {}, onPatch, onRefresh, onArchive, onDelete, onNewScratch }) {
  const settings = useThreadSettings();
  const [menu, setMenu] = useState(null);
  const [toast, setToast] = useState(null);
  const [sharing, setSharing] = useState(null);
  const timer = useRef(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  useEffect(() => { api("/api/thread-settings").then((result) => result?.settings && setThreadSettings(result.settings)).catch(() => {}); }, [api]);

  const dismiss = useCallback(() => { clearTimeout(timer.current); setToast(null); }, []);
  const show = useCallback((next) => {
    clearTimeout(timer.current);
    setToast({ ...next, key: Date.now() });
    timer.current = setTimeout(() => setToast(null), next.undo ? UNDO_MS : 3200);
  }, []);

  const apply = useCallback(async (targets, action, { quiet = false } = {}) => {
    // Pins and order are personal: every viewer sets their own, even on a read-only thread.
    const personal = ["pin", "unpin", "rank"].includes(action.type);
    const list = targets.filter((session) => session && !(session.core && action.type === "pin") && (personal || session.canEdit !== false || session.canDrive));
    if (!list.length) return;
    const now = Date.now();
    try { for (const session of list) onPatch?.(session.id, applyThreadAction(session, action, now, sessionsRef.current)); }
    catch (error) { show({ message: error.message, tone: "error" }); return; }
    try {
      const { results } = await api("/api/threads/organize", { method: "POST", body: JSON.stringify({ ids: list.map((session) => session.id), action }) });
      for (const result of results) onPatch?.(result.id, result.thread);
      if (quiet || !UNDOABLE.includes(action.type)) return;
      const snapshots = Object.fromEntries(results.map((result) => [result.id, result.previous]));
      // Consecutive actions of the same kind are undone together.
      setToast((current) => {
        const merge = current?.undo && current.type === action.type && Date.now() - current.key < UNDO_MS;
        const merged = merge ? { ...snapshots, ...current.snapshots } : snapshots;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setToast(null), UNDO_MS);
        return { key: Date.now(), type: action.type, snapshots: merged, undo: true, message: (LABELS[action.type] || (() => tr("common.doneTaskState")))(Object.keys(merged).length, action) };
      });
    } catch (error) {
      show({ message: error.message, tone: "error" });
      onRefresh?.();
    }
  }, [api, onPatch, onRefresh, show]);

  const undo = useCallback(async () => {
    if (!toast?.undo) return;
    const { snapshots } = toast;
    dismiss();
    for (const [id, snapshot] of Object.entries(snapshots)) onPatch?.(id, snapshot);
    try { await api("/api/threads/organize", { method: "POST", body: JSON.stringify({ snapshots }) }); }
    catch (error) { show({ message: error.message, tone: "error" }); onRefresh?.(); }
  }, [toast, api, onPatch, onRefresh, dismiss, show]);

  useEffect(() => {
    const onMenu = (event) => setMenu({ ...event.detail, sub: null });
    const onAction = (event) => apply(event.detail.sessions, event.detail.action, event.detail);
    const onToast = (event) => show(event.detail);
    window.addEventListener(THREAD_MENU_EVENT, onMenu);
    window.addEventListener(THREAD_ACTION_EVENT, onAction);
    window.addEventListener(THREAD_TOAST_EVENT, onToast);
    const onShare = (event) => setSharing(event.detail?.session || null);
    window.addEventListener(SHARE_AGENT_EVENT, onShare);
    return () => { window.removeEventListener(SHARE_AGENT_EVENT, onShare); window.removeEventListener(THREAD_MENU_EVENT, onMenu); window.removeEventListener(THREAD_ACTION_EVENT, onAction); window.removeEventListener(THREAD_TOAST_EVENT, onToast); };
  }, [apply, show]);

  useEffect(() => {
    const onKey = (event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z" && toast?.undo && !editable(event.target)) { event.preventDefault(); undo(); }
      else if (mod && event.altKey && event.code === "KeyN") { event.preventDefault(); onNewScratch?.(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toast, undo, onNewScratch]);

  const copy = async (text, message) => { await writeClipboard(text).catch(() => {}); show({ message }); };
  const live = menu ? sessions.find((session) => session.id === menu.session.id) || menu.session : null;

  return <>
    {live && <ThreadMenu session={live} x={menu.x} y={menu.y} sub={menu.sub} lane={threadLane(live, { interactedAt: interactions[live.id], workingSection: settings.workingSection })}
      presets={settings.snoozePresets} projects={projects} pinned={sessions.filter((session) => session.favorite)}
      onSub={(sub) => setMenu((current) => current && { ...current, sub: current.sub === sub ? null : sub })}
      onClose={() => setMenu(null)}
      onAction={(action) => { setMenu(null); apply([live], action); }}
      onCopy={(kind) => { setMenu(null); if (kind === "reference") copy(threadReference(live), tr("threads.referenceCopiedPasteIntoMessage")); else if (kind === "link") copy(threadLink(live), tr("threads.threadLinkCopied")); else copy(live.id, tr("threads.idCopied")); }}
      onProject={async (projectId) => {
        setMenu(null);
        try {
          let target = projectId;
          if (projectId === "__new__") target = (await api("/api/projects", { method: "POST", body: JSON.stringify({ name: live.name, rootPath: live.cwd }) })).project.id;
          const result = await api(`/api/sessions/${encodeURIComponent(live.id)}`, { method: "PATCH", body: JSON.stringify({ projectId: target }) });
          onPatch?.(live.id, { projectId: target, scratch: false, project: result.session?.project || null });
          show({ message: projectId === "__new__" ? tr("threads.projectCreatedThread") : tr("threads.threadAttachedProject") });
          onRefresh?.();
        } catch (error) { show({ message: error.message, tone: "error" }); }
      }}
      manager={projectManagerAction(live, projects.find((project) => project.id === live.projectId), api)}
      onManager={async (action) => {
        setMenu(null);
        try { show({ message: await action.save() }); onRefresh?.(); } catch (error) { show({ message: error.message, tone: "error" }); }
      }}
      onShare={() => { setMenu(null); setSharing(live); }}
      onArchive={() => { setMenu(null); onArchive?.(live); }}
      onDelete={() => { setMenu(null); onDelete?.(live); }} />}
    {sharing && <AgentShare api={api} session={sessions.find((item) => item.id === sharing.id) || sharing} projects={projects} onPatch={onPatch} onRefresh={onRefresh} onDone={(message) => { if (message) show({ message }); }} onClose={() => setSharing(null)} />}
    {toast && <div className={`ny-undo-toast${toast.tone === "error" ? " error" : ""}`} role="status" aria-live="polite" key={toast.key}>
      <span>{toast.message}</span>
      {toast.undo && <button type="button" onClick={undo} title={tr("threads.undoCtrlZ")}>{tr("common.cancel")}<kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl Z"}</kbd></button>}
      <button type="button" className="ny-undo-close" aria-label={tr("common.close")} onClick={dismiss}><AppIcon name="close" size={13}/></button>
      {toast.undo && <i className="ny-undo-progress" aria-hidden="true" />}
    </div>}
  </>;
}

// Thread context menu: submenus expand in place to stay usable by keyboard and finger.
// An agent in a project follows the project's sharing; an agent on its own carries its own.
export function agentShareTarget(session, projects = []) {
  const project = session.projectId ? projects.find((item) => item.id === session.projectId) : null;
  if (project) return { kind: "project", project, allowed: project.canEdit !== false };
  return { kind: "agent", allowed: session.canEdit !== false, sharing: session.sharing || (session.shared ? { mode: "everyone", access: "write", users: [] } : { mode: "private", users: [] }) };
}

function AgentShare({ api, session, projects, onPatch, onRefresh, onDone, onClose }) {
  const target = agentShareTarget(session, projects);
  if (!target.allowed) return null;
  const save = target.kind === "project"
    ? async (value) => { await api(`/api/projects/${encodeURIComponent(target.project.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: value }) }); onDone(tr("threads.projectSharingSaved")); onRefresh?.(); }
    : async (value) => { await api(`/api/sessions/${encodeURIComponent(session.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: value }) }); onPatch?.(session.id, { sharing: value, shared: value.mode !== "private" }); onDone(tr("threads.agentSharingSaved")); onRefresh?.(); };
  return <React.Suspense fallback={null}>
    <ShareDialog api={api} title={target.kind === "project" ? target.project.name : session.name}
      kindLabel={target.kind === "project" ? tr("threads.wholeProjectAgentAgentsTasks") : tr("common.agent")}
      sharing={target.kind === "project" ? target.project.sharing : target.sharing} ownerId={session.owner?.id || session.profileId}
      privateHint={target.kind === "agent" ? tr("common.only") : undefined} defaultAccess="write" onSave={save} onClose={onClose} />
  </React.Suspense>;
}

function ThreadMenu({ session, x, y, sub, lane, presets, projects, pinned, manager, onSub, onClose, onAction, onCopy, onProject, onManager, onShare, onArchive, onDelete }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const [custom, setCustom] = useState("");
  const parsed = useMemo(() => parseSnooze(custom), [custom]);
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPosition({ left: Math.max(8, Math.min(x, innerWidth - box.width - 8)), top: Math.max(8, Math.min(y, innerHeight - box.height - 8)) });
  }, [x, y, sub]);
  useEffect(() => {
    ref.current?.querySelector("[role=menuitem]")?.focus();
    const away = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    const key = (event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (!["ArrowDown", "ArrowUp"].includes(event.key) || !ref.current) return;
      event.preventDefault();
      const items = [...ref.current.querySelectorAll("[role=menuitem]:not([disabled])")];
      const index = items.indexOf(document.activeElement);
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key); };
  }, [onClose]);

  const now = Date.now();
  const words = { tomorrow: tr("common.tomorrow") };
  const item = (icon, label, onClick, { hint, expanded, disabled } = {}) => (
    <button type="button" role="menuitem" disabled={disabled} aria-expanded={expanded} onClick={onClick}>
      <ThreadIcon name={icon} /><span>{label}</span>{hint && <small>{hint}</small>}{expanded !== undefined && <i className="ny-menu-caret" aria-hidden="true">›</i>}
    </button>
  );
  const order = pinned.slice().sort((a, b) => (a.threadRank ?? 0) - (b.threadRank ?? 0));
  const position_ = order.findIndex((item_) => item_.id === session.id);
  const move = (delta) => {
    const other = order[position_ + delta];
    if (!other) return;
    onAction({ type: "rank", rank: (other.threadRank ?? 0) + (delta < 0 ? -0.5 : 0.5) });
  };
  // Teammates with write access drive the thread; moving, archiving and deleting stay with the owner.
  const owner = session.canEdit !== false;
  const readOnly = !owner && !session.canDrive;

  return (
    <div className="ny-thread-menu" role="menu" aria-label={tr("threads.threadActions", session.name)} ref={ref} style={position} onContextMenu={(event) => event.preventDefault()}>
      <header>{session.name}{lane !== "active" && <small>{{ pinned: tr("common.pinnedSingular"), working: tr("common.workingLane"), snoozed: tr("threads.snoozedUntil", wakeLabel(session.snoozedUntil, now, LOCALE, words)), settled: tr("threads.settledSingular") }[lane]}</small>}</header>
      {!session.core && (session.favorite ? item("unpin", tr("common.unpin"), () => onAction({ type: "unpin" })) : item("pin", tr("common.pin"), () => onAction({ type: "pin" })))}
      {session.favorite && !session.core && order.length > 1 && <div className="ny-menu-pair">
        {item("up", tr("threads.moveUp"), () => move(-1), { disabled: position_ <= 0 })}
        {item("down", tr("threads.moveDown"), () => move(1), { disabled: position_ < 0 || position_ >= order.length - 1 })}
      </div>}
      {!readOnly && <>
        {lane === "settled" ? item("unsettle", tr("common.reopenBackInProgress"), () => onAction({ type: "unsettle" })) : item("settle", tr("common.settle"), () => onAction({ type: "settle" }), { hint: tr("threads.doneNow") })}
        {lane === "snoozed" ? item("wake", tr("threads.wakeNow"), () => onAction({ type: "wake" })) : item("snooze", tr("common.snooze"), () => onSub("snooze"), { expanded: sub === "snooze" })}
        {sub === "snooze" && <div className="ny-menu-sub" role="group" aria-label={tr("threads.snoozeUntil")}>
          {presets.map((preset) => { const until = parseSnooze(preset, now); return until && item("clock", snoozeLabel(preset), () => onAction({ type: "snooze", until }), { hint: wakeLabel(until, now, LOCALE, words) }); })}
          {item("snooze", "Indefinitely", () => onAction({ type: "snooze", until: "indefinite" }), { hint: "∞" })}
          <form className="ny-menu-custom" onSubmit={(event) => { event.preventDefault(); if (parsed) onAction({ type: "snooze", until: parsed }); }}>
            <input aria-label={tr("threads.customSnooze")} placeholder={tr("threads.2HTomorrow800")} value={custom} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
            <input type="datetime-local" aria-label={tr("threads.wakeDateTime")} onChange={(event) => { const at = Date.parse(event.target.value); if (at > Date.now()) onAction({ type: "snooze", until: at }); }} />
            {custom && <small className={parsed ? "" : "invalid"}>{parsed ? tr("common.wakes", wakeLabel(parsed, now, LOCALE, words)) : tr("threads.durationTimeNotRecognized")}</small>}
          </form>
        </div>}
        {item("auto", tr("threads.autoSettle"), () => onSub("auto"), { expanded: sub === "auto", hint: session.autoSettle === "never" ? tr("common.never") : tr("common.default") })}
        {sub === "auto" && <div className="ny-menu-sub" role="group">
          {item(session.autoSettle === "never" ? "blank" : "check", tr("threads.defaultSettings"), () => onAction({ type: "auto-settle", mode: "default" }))}
          {item(session.autoSettle === "never" ? "check" : "blank", tr("threads.neverThread"), () => onAction({ type: "auto-settle", mode: "never" }))}
        </div>}
        <hr />
      </>}
      {item("copy", tr("common.copy"), () => onSub("copy"), { expanded: sub === "copy" })}
      {sub === "copy" && <div className="ny-menu-sub" role="group">
        {item("chip", tr("threads.reference"), () => onCopy("reference"), { hint: tr("threads.agentChip") })}
        {item("link", tr("threads.threadLink"), () => onCopy("link"))}
        {item("id", tr("common.login"), () => onCopy("id"), { hint: tr("threads.scripts") })}
      </div>}
      {owner && <>
        {!session.core && item("folder", session.projectId ? tr("common.switchProject") : tr("threads.attachProject"), () => onSub("project"), { expanded: sub === "project" })}
        {sub === "project" && <div className="ny-menu-sub ny-menu-scroll" role="group">
          {!session.projectId && session.cwd && item("plus", tr("threads.turnIntoProject"), () => onProject("__new__"), { hint: tr("threads.keepsFolder") })}
          {projects.filter((project) => project.id !== session.projectId && project.canEdit !== false).map((project) => item("folder", project.name, () => onProject(project.id)))}
        </div>}
      </>}
      {manager && item("manager", manager.label, () => onManager(manager))}
      {owner && (() => {
        const target = agentShareTarget(session, projects);
        const shared = target.kind === "project" ? target.project.shared : target.sharing.mode !== "private";
        return item("share", tr("common.share"), onShare, { disabled: !target.allowed, hint: !target.allowed ? tr("threads.projectOwner") : target.kind === "project" ? tr("common.project3", target.project.name) : shared ? tr("common.shared3") : null });
      })()}
      {!readOnly && item("sliders", tr("common.manageSkills"), () => { onClose(); window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } })); })}
      {owner && !session.core && <>
        <hr />
        {item("archive", tr("common.archive"), onArchive)}
        {onDelete && item("trash", tr("common.delete"), onDelete)}
      </>}
    </div>
  );
}

// Handy entry point for the sidebar: a lane's "main" action.
export function primaryAction(lane) {
  if (lane === "snoozed") return { type: "wake", label: tr("threads.wake"), icon: "wake" };
  if (lane === "settled") return { type: "unsettle", label: tr("common.reopenBackInProgress"), icon: "unsettle" };
  return { type: "settle", label: tr("common.settle"), icon: "settle" };
}

export { runThreadAction };
