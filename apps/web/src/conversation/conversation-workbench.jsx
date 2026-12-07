// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { describePrompt } from "../../../../packages/shared/approval-card.js";
import "./conversation-workbench.css";
import { chipLabel } from "../tool-activity.jsx";

export const WORKBENCH_WIDTH = { min: 280, max: 760, initial: 340 };
const WIDTH_KEY = "noyau:workbench-width";
const PANE_KEY = "noyau:workbench-pane";
// The conversation keeps at least this much room beside the panel.
const THREAD_MIN = 420;
const DIFF_REFRESH_MS = 20_000;
const RECENT_CALLS = 12;

export function clampWorkbenchWidth(value, viewport = typeof window === "undefined" ? 1440 : window.innerWidth) {
  const max = Math.max(WORKBENCH_WIDTH.min, Math.min(WORKBENCH_WIDTH.max, viewport - THREAD_MIN));
  const width = Number(value) || WORKBENCH_WIDTH.initial;
  return Math.round(Math.min(max, Math.max(WORKBENCH_WIDTH.min, width)));
}

export function useWorkbenchWidth() {
  const [width, setWidthState] = useState(() => {
    try { return clampWorkbenchWidth(localStorage.getItem(WIDTH_KEY)); } catch { return WORKBENCH_WIDTH.initial; }
  });
  const setWidth = useCallback((value) => {
    const next = clampWorkbenchWidth(value);
    setWidthState(next);
    try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* private mode */ }
  }, []);
  return [width, setWidth];
}

// Old links and menus still ask for "requests": that list now lives in History.
export function normalizePane(pane) {
  return pane === "requests" ? "history" : pane || null;
}

export function useWorkbenchPane() {
  const [pane, setPaneState] = useState(() => { try { return normalizePane(localStorage.getItem(PANE_KEY)); } catch { return null; } });
  const setPane = useCallback((value) => {
    const next = normalizePane(value);
    setPaneState(next);
    try { if (next) localStorage.setItem(PANE_KEY, next); } catch { /* private mode */ }
  }, []);
  return [pane, setPane];
}

// Without a saved choice: what waits for the founder first, then the plan, then live activity.
export function pickPane(tabs, wanted) {
  if (tabs.some((tab) => tab.id === wanted)) return wanted;
  return (tabs.find((tab) => tab.id === "pending" && tab.badge) || tabs.find((tab) => tab.id === "plan" && tab.badge) || tabs.find((tab) => tab.id === "activity") || tabs[0])?.id;
}

const STEP_MARKS = { done: "✓", failed: "✕", skipped: "–", in_progress: "●" };

export function PlanSteps({ steps }) {
  return (
    <ol className="agent-chat-steps-list">
      {steps.map((step, index) => (
        <li key={`${index}-${step.title}`} className={`agent-chat-step is-${step.status}`}>
          <span className="agent-chat-step-track" aria-hidden="true">
            <span className="agent-chat-step-dot">{STEP_MARKS[step.status] || ""}</span>
          </span>
          <span className="agent-chat-step-title">{step.title}</span>
        </li>
      ))}
    </ol>
  );
}

function Empty({ icon, children }) {
  return <p className="agent-workbench-empty"><AppIcon name={icon} size={16} /><span>{children}</span></p>;
}

export function PlanPane({ planSteps }) {
  if (!planSteps?.steps?.length) return <Empty icon="list">{tr("workbench.noPlan")}</Empty>;
  return (
    <div className="agent-workbench-plan">
      <div className="agent-workbench-plan-head">
        <strong>{`${planSteps.done}/${planSteps.total} ${tr("conversation.steps")}`}</strong>
        <span className="agent-chat-steps-bar" aria-hidden="true"><i style={{ width: `${Math.round((planSteps.done / Math.max(1, planSteps.total)) * 100)}%` }} /></span>
      </div>
      <PlanSteps steps={planSteps.steps} />
    </div>
  );
}

// Everything that blocks the agent until the founder answers. The answer itself stays in the conversation card.
export function PendingPane({ prompt, secretRequest, questions, onShowPrompt, onReply, onLocate }) {
  const card = prompt ? describePrompt(prompt) : null;
  if (!card && !secretRequest && !questions.length) return <Empty icon="check">{tr("workbench.nothingPending")}</Empty>;
  return (
    <ul className="agent-workbench-pending">
      {card && (
        <li className={`agent-workbench-pending-item is-${card.kind}`}>
          <small>{card.kind === "approval" ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}</small>
          {card.kind === "approval" && card.context ? <code>{card.context}</code> : <p>{card.title || card.context}</p>}
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      )}
      {secretRequest && (
        <li className="agent-workbench-pending-item is-secret">
          <small>{tr("workbench.secretRequested")}</small>
          <p>{secretRequest.title || secretRequest.host}</p>
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      )}
      {questions.map((item) => (
        <li key={item.id} className="agent-workbench-pending-item is-question">
          <small>{tr("workbench.openQuestion")}</small>
          <p>{item.question}</p>
          <div className="agent-workbench-pending-actions">
            <button type="button" onClick={() => onReply(item.question)}>{tr("common.reply")}</button>
            <button type="button" className="quiet" onClick={() => onLocate(item.messageId)}>{tr("workbench.locate")}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

// Live output of the agent and its latest tool calls; developers also get the raw commands.
export function ActivityPane({ activity, tools, technical, working, onTerminal }) {
  const recent = (tools || []).slice(-RECENT_CALLS).reverse();
  return (
    <div className="agent-workbench-activity">
      {activity ? <pre className="agent-workbench-live" aria-live="polite">{activity}</pre> : <Empty icon={working ? "spinner" : "terminal"}>{working ? tr("workbench.noOutputYet") : tr("workbench.idle")}</Empty>}
      {recent.length > 0 && (
        <ol className="agent-workbench-calls" aria-label={tr("workbench.recentTools")}>
          {recent.map((call, index) => (
            <li key={call.id || index} className={`is-${call.status || "done"}`}>
              <span className="tool-chip">{chipLabel(call, technical)}</span>
              <span className="agent-workbench-call-title" title={technical ? call.command || call.title : call.title}>{technical ? call.command || call.title : call.title}</span>
            </li>
          ))}
        </ol>
      )}
      {technical && onTerminal && <button type="button" className="agent-workbench-action" onClick={onTerminal}><AppIcon name="terminal" size={14} />{tr("terminal.showTerminal")}</button>}
    </div>
  );
}

function diffSource(state) {
  if (!state?.repo) return null;
  if (state.dirty) return "uncommitted";
  return state.onBase ? null : "base";
}

// Compact list of changed files; the full diff opens in the Git drawer.
export function DiffPane({ api, sessionId, onOpenChanges }) {
  const [state, setState] = useState(null);
  const [files, setFiles] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const base = `/api/sessions/${encodeURIComponent(sessionId)}/git`;
    try {
      const value = await api(`${base}/state`);
      setState(value);
      const source = diffSource(value);
      setFiles(source ? (await api(`${base}/diff?source=${source}`)).files || [] : []);
      setError("");
    } catch (failure) { setError(failure.message); }
  }, [api, sessionId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, DIFF_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  if (error) return <Empty icon="alert">{error}</Empty>;
  if (!state || !files) return <Empty icon="spinner">{tr("common.loading")}</Empty>;
  const totals = files.reduce((sum, file) => ({ added: sum.added + (file.added || 0), removed: sum.removed + (file.removed || 0) }), { added: 0, removed: 0 });
  return (
    <div className="agent-workbench-diff">
      <p className="agent-workbench-branch">
        <AppIcon name="gitBranch" size={13} /><code>{state.branch}</code>
        {!state.onBase && state.base && <span>→ <code>{state.base}</code></span>}
        {files.length > 0 && <span className="agent-workbench-totals"><i className="add">+{totals.added}</i> <i className="del">−{totals.removed}</i></span>}
      </p>
      {files.length === 0 ? <Empty icon="check">{tr("workbench.noChanges")}</Empty> : (
        <ul className="agent-workbench-files">
          {files.map((file) => (
            <li key={file.path}>
              <button type="button" title={file.path} onClick={() => onOpenChanges?.({ path: file.path })}>
                <span className="agent-workbench-file-name">{file.path.split("/").pop()}<small>{file.path.split("/").slice(0, -1).join("/")}</small></span>
                <span className="agent-workbench-totals"><i className="add">+{file.added || 0}</i> <i className="del">−{file.removed || 0}</i></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="agent-workbench-action" onClick={() => onOpenChanges?.({})}><AppIcon name="gitBranch" size={14} />{tr("workbench.openFullDiff")}</button>
    </div>
  );
}

function Badge({ tab }) {
  if (!tab.badge) return null;
  return <small className={`agent-workbench-badge${tab.tone ? ` tone-${tab.tone}` : ""}`}>{tab.badge}</small>;
}

function ResizeHandle({ width, onResize }) {
  const drag = useRef(null);
  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, width };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => { if (drag.current) onResize(drag.current.width + drag.current.x - event.clientX); };
  const onPointerUp = () => { drag.current = null; };
  const onKeyDown = (event) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft") { event.preventDefault(); onResize(width + step); }
    if (event.key === "ArrowRight") { event.preventDefault(); onResize(width - step); }
  };
  return <div className="agent-workbench-resize" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={tr("workbench.resize")} aria-valuenow={width} aria-valuemin={WORKBENCH_WIDTH.min} aria-valuemax={WORKBENCH_WIDTH.max} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKeyDown} onDoubleClick={() => onResize(WORKBENCH_WIDTH.initial)} />;
}

// Right-hand panel of the conversation: one tab per kind of context, a rail of icons when folded.
export function ConversationWorkbench({ tabs, pane, setPane, open, setOpen, narrow, width, onResize }) {
  const active = tabs.find((tab) => tab.id === pane) || tabs[0];
  const pending = tabs.find((tab) => tab.id === "pending");
  if (!open) {
    if (narrow) return (
      <button type="button" className="agent-chat-timeline-toggle-btn" onClick={() => setOpen(true)} aria-label={tr("workbench.show")}>
        <span className="agent-chat-timeline-open-arrow">‹</span>
        {pending?.badge ? <Badge tab={pending} /> : null}
      </button>
    );
    return (
      <nav className="agent-workbench-rail" aria-label={tr("conversation.sidePanel")}>
        <button type="button" className="agent-workbench-toggle" onClick={() => setOpen(true)} title={tr("workbench.show")} aria-label={tr("workbench.show")} aria-expanded="false">
          <AppIcon name="sidebar" size={15} />
        </button>
        {tabs.map((tab) => (
          <button type="button" key={tab.id} className={tab.badge ? "has-badge" : ""} title={tab.label} aria-label={tab.badge ? `${tab.label} · ${tab.badge}` : tab.label} onClick={() => { setPane(tab.id); setOpen(true); }}>
            <AppIcon name={tab.icon} size={15} />{tab.tone && <Badge tab={tab} />}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <>
      {!narrow && <ResizeHandle width={width} onResize={onResize} />}
      <header className="agent-workbench-head">
        <div className="agent-workbench-tabs" role="tablist" aria-label={tr("conversation.sidePanel")}>
          {tabs.map((tab) => {
            const selected = tab.id === active.id;
            return (
              <button type="button" role="tab" key={tab.id} id={`workbench-tab-${tab.id}`} aria-selected={selected} aria-controls="workbench-panel" className={selected ? "on" : ""} title={tab.label} aria-label={tab.badge ? `${tab.label} · ${tab.badge}` : tab.label} onClick={() => setPane(tab.id)}>
                <AppIcon name={tab.icon} size={14} />
                {selected && <span className="agent-workbench-tab-label">{tab.label}</span>}
                <Badge tab={tab} />
              </button>
            );
          })}
        </div>
        {!narrow && (
          <button type="button" className="agent-workbench-toggle" onClick={() => setOpen(false)} title={tr("workbench.hide")} aria-label={tr("workbench.hide")} aria-expanded="true">
            <AppIcon name="sidebar" size={15} />
          </button>
        )}
      </header>
      <div className={`agent-workbench-body pane-${active.id}`} role="tabpanel" id="workbench-panel" aria-labelledby={`workbench-tab-${active.id}`}>
        {active.render()}
      </div>
    </>
  );
}
