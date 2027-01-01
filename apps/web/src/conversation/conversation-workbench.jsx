// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StepProgress } from "../ui/step-progress.jsx";
import { AppIcon } from "../app-icon.jsx";
import { ResizeHandle } from "../ui/resize-handle.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { useSidebarLayout } from "../shell/sidebar-layout.js";
import { tr } from "../i18n.js";
import { AskedFrame, askedOf } from "../asked-frame.jsx";
import { describePrompt } from "../../../../packages/shared/approval-card.js";
import "./conversation-workbench.css";
import "./workbench-essentials.css";
import { chipLabel } from "../tool-activity.jsx";
import { describeApproval } from "../google-approvals.jsx";
import { memoryRequestTitle } from "./memory-request-card.jsx";
import { changeTitle } from "./change-request-title.js";
import { connectTitle } from "./plugin-connect-card.jsx";

export const WORKBENCH_WIDTH = { min: 280, max: 760, initial: 340, wide: 520 };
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

// Without a saved width the panel grows with the screen (CSS px, so after the wide-screen scale).
export function defaultWorkbenchWidth(viewport = typeof window === "undefined" ? 1440 : window.innerWidth) {
  return Math.round(Math.min(WORKBENCH_WIDTH.wide, Math.max(WORKBENCH_WIDTH.initial, viewport * 0.22)));
}

export function useWorkbenchWidth() {
  const [width, setWidthState] = useState(() => {
    try { return clampWorkbenchWidth(localStorage.getItem(WIDTH_KEY) || defaultWorkbenchWidth()); } catch { return WORKBENCH_WIDTH.initial; }
  });
  const setWidth = useCallback((value) => {
    const next = clampWorkbenchWidth(value);
    setWidthState(next);
    try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* private mode */ }
  }, []);
  return [width, setWidth];
}

// The stacked modules live together on the Overview; other panes take the whole column.
export const OVERVIEW = "overview";
const COLLAPSED_KEY = "noyau:workbench-collapsed";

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

// A full-column pane when one is asked for, the Overview otherwise (a module id opens the Overview on that module).
export function pickPane(tabs, wanted) {
  return tabs.some((tab) => tab.id === wanted && !tab.stack && !tab.onOpen) ? wanted : OVERVIEW;
}

function useCollapsedModules() {
  const [collapsed, setCollapsed] = useState(() => { try { const list = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; } });
  const toggle = useCallback((id, force) => setCollapsed((list) => {
    const fold = force ?? !list.includes(id);
    const next = fold ? [...new Set([...list, id])] : list.filter((item) => item !== id);
    try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  }), []);
  return [collapsed, toggle];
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
        <StepProgress done={planSteps.done} total={planSteps.total} />
      </div>
      <PlanSteps steps={planSteps.steps} />
    </div>
  );
}

// Everything that blocks the agent until the founder answers. The answer itself stays in the conversation card.
export function PendingPane({ prompt, onTerminal = null, secretRequest, googleApprovals = [], pluginConnections = [], changeRequests = [], memoryRequests = [], questions, onShowPrompt, onReply, onLocate, onDismiss }) {
  const card = prompt ? describePrompt(prompt) : null;
  if (!card && !secretRequest && !googleApprovals.length && !pluginConnections.length && !changeRequests.length && !memoryRequests.length && !questions.length) return <Empty icon="check">{tr("workbench.nothingPending")}</Empty>;
  return (
    <ul className="agent-workbench-pending">
      {card && (
        <li className={`agent-workbench-pending-item is-${card.kind}`}>
          <small>{card.kind === "approval" ? tr("pane.permissionRequested") : tr("pane.agentQuestion")}</small>
          {card.kind === "approval" ? <AskedFrame asked={askedOf(prompt, card)} onTerminal={onTerminal} /> : <p>{card.title || card.context}</p>}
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
      {googleApprovals.map((approval) => (
        <li key={approval.id} className="agent-workbench-pending-item is-google">
          <small>{tr("google.approval.badge")}</small>
          <p>{describeApproval(approval).title}</p>
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      ))}
      {pluginConnections.map((request) => (
        <li key={request.id} className="agent-workbench-pending-item is-secret">
          <small>{tr("plugins.connectBadge")}</small>
          <p>{connectTitle(request)}</p>
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      ))}
      {changeRequests.map((request) => (
        <li key={request.id} className="agent-workbench-pending-item is-secret">
          <small>{tr("changes.badge")}</small>
          <p>{changeTitle(request)}</p>
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      ))}
      {memoryRequests.map((item) => (
        <li key={item.id} className="agent-workbench-pending-item is-secret">
          <small>{tr("memoryRequest.badge")}</small>
          <p>{memoryRequestTitle(item)}</p>
          <button type="button" onClick={onShowPrompt}>{tr("workbench.answer")}</button>
        </li>
      ))}
      {questions.map((item) => (
        <li key={item.id} className="agent-workbench-pending-item is-question">
          <div className="agent-workbench-pending-head">
            <small>{tr("workbench.openQuestion")}</small>
            {onDismiss && <button type="button" className="agent-workbench-dismiss" onClick={() => onDismiss(item.id)} aria-label={tr("workbench.dismissQuestion")} title={tr("workbench.dismissQuestion")}><AppIcon name="close" size={14} /></button>}
          </div>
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

const totalsOf = (files) => files.reduce((sum, file) => ({ added: sum.added + (file.added || 0), removed: sum.removed + (file.removed || 0) }), { added: 0, removed: 0 });

const NO_CHANGES = { sessionId: null, state: null, files: null, error: "" };

// Branch and changed files of the agent's repository, read again every 20 s while the page is visible.
export function useGitChanges(api, sessionId, isWanted = true) {
  const [read, setRead] = useState(NO_CHANGES);
  useEffect(() => {
    if (!isWanted) { setRead(NO_CHANGES); return undefined; }
    const base = `/api/sessions/${encodeURIComponent(sessionId)}/git`;
    let latest = 0;
    const load = async () => {
      const turn = ++latest;
      // An answer that comes after the next question, or after the panel moved to another agent, is dropped.
      const keep = (part) => { if (turn === latest) setRead((before) => ({ ...(before.sessionId === sessionId ? before : NO_CHANGES), sessionId, ...part })); };
      try {
        const value = await api(`${base}/state`);
        keep({ state: value });
        const source = diffSource(value);
        keep({ files: source ? (await api(`${base}/diff?source=${source}`)).files || [] : [], error: "" });
      } catch (failure) { keep({ error: failure.message }); }
    };
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, DIFF_REFRESH_MS);
    return () => { latest = -1; clearInterval(timer); };
  }, [api, sessionId, isWanted]);
  // Checked while drawing: the previous agent's branch never shows, not even for one frame.
  const { state, files, error } = isWanted && read.sessionId === sessionId ? read : NO_CHANGES;
  return { state, files, error, totals: totalsOf(files || []) };
}

// Compact list of changed files; the full diff opens in the Git drawer.
export function DiffPane({ api, sessionId, onOpenChanges }) {
  const { state, files, error, totals } = useGitChanges(api, sessionId);
  if (error) return <Empty icon="alert">{error}</Empty>;
  if (!state || !files) return <Skeleton kind="nav" count={3} className="agent-workbench-loading" />;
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

// One module of the Overview: a header that folds it, its content below. A module with nothing to show is one line.
function WorkbenchModule({ tab, collapsed, onToggle, fill }) {
  if (tab.empty) return (
    <section className={`agent-workbench-module is-empty mod-${tab.id}`} aria-label={tab.label}>
      <p className="agent-workbench-module-line"><AppIcon name={tab.emptyIcon || "check"} size={14} /><span>{tab.empty}</span></p>
    </section>
  );
  const headId = `workbench-module-${tab.id}`;
  return (
    <section className={`agent-workbench-module mod-${tab.id}${collapsed ? " collapsed" : ""}${fill ? " fill" : ""}`} aria-labelledby={headId} data-module={tab.id}>
      <h3 className="agent-workbench-module-head">
        <button type="button" id={headId} aria-expanded={!collapsed} aria-label={tab.badge ? `${tab.label} · ${tab.badge}` : tab.label} onClick={onToggle}>
          <AppIcon name={tab.icon} size={14} />
          <span className="agent-workbench-module-title">{tab.label}</span>
          <Badge tab={tab} />
          <span className="agent-workbench-module-chevron" aria-hidden="true"><AppIcon name="chevron-down" size={14} /></span>
        </button>
      </h3>
      {!collapsed && <div className={`agent-workbench-module-body body-${tab.id}`}>{tab.render()}</div>}
    </section>
  );
}

// Step of the guided tour that points at a tool.
const tourAnchor = (tab) => (tab.id === "files" ? "files" : undefined);

// Computer: what waits and the plan first, then the essentials, then the tools by name; nothing else is open at rest.
// Phone (isTabbed): every module stacked under the tabs.
function Overview({ modules, tools, essentials, focus, onSelect, isTabbed }) {
  const [collapsed, toggle] = useCollapsedModules();
  const stack = useRef(null);
  // Asked for a module (a link, a badge): unfold it and bring it into view.
  useEffect(() => {
    if (!focus || !modules.some((tab) => tab.id === focus.id)) return;
    toggle(focus.id, false);
    requestAnimationFrame(() => stack.current?.querySelector(`[data-module="${focus.id}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [focus]);
  if (isTabbed) {
    // The last unfolded module takes the remaining height: the column is never mostly empty.
    const filler = [...modules].reverse().find((tab) => !tab.empty && !collapsed.includes(tab.id))?.id;
    return (
      <div className="agent-workbench-stack" ref={stack} role="tabpanel" id="workbench-panel" aria-labelledby={`workbench-tab-${OVERVIEW}`}>
        {modules.map((tab) => <WorkbenchModule key={tab.id} tab={tab} collapsed={collapsed.includes(tab.id)} fill={tab.id === filler} onToggle={() => toggle(tab.id)} />)}
      </div>
    );
  }
  return (
    <div className="agent-workbench-stack" ref={stack} id="workbench-panel">
      {modules.filter((tab) => !tab.empty).map((tab) => <WorkbenchModule key={tab.id} tab={tab} collapsed={collapsed.includes(tab.id)} onToggle={() => toggle(tab.id)} />)}
      {essentials}
      <section className="nyes-section" aria-labelledby="workbench-tools">
        <h3 id="workbench-tools">{tr("workbench.tools")}</h3>
        <ul className="nyes-tools">
          {tools.map((tab) => <li key={tab.id}><button type="button" className="nyes-row" data-tour={tourAnchor(tab)} onClick={() => onSelect(tab.id)}><AppIcon name={tab.icon} size={15} /><span>{tab.label}</span>{tab.badge && <small>{tab.badge}</small>}</button></li>)}
        </ul>
      </section>
    </div>
  );
}

function WorkbenchTabs({ entries, active, onSelect }) {
  return (
    <header className="agent-workbench-head">
      <div className="agent-workbench-tabs" role="tablist" aria-label={tr("conversation.sidePanel")}>
        {entries.map((tab) => {
          const selected = tab.id === active.id;
          return (
            <button type="button" role="tab" key={tab.id} id={`workbench-tab-${tab.id}`} aria-selected={selected} aria-controls="workbench-panel" className={selected ? "on" : ""} title={tab.label} aria-label={tab.badge ? `${tab.label} · ${tab.badge}` : tab.label} onClick={() => onSelect(tab.id)}>
              <AppIcon name={tab.icon} size={14} />
              {selected && <span className="agent-workbench-tab-label">{tab.label}</span>}
              <Badge tab={tab} />
            </button>
          );
        })}
      </div>
    </header>
  );
}

// Right-hand panel of the conversation: the Overview stacks the everyday modules, the less used panes keep an icon.
export function ConversationWorkbench({ tabs, pane, setPane, open, setOpen, narrow, width, onResize, essentials = null, hasToggle = true, isTabbed = false }) {
  const modules = tabs.filter((tab) => tab.stack);
  const pending = modules.find((tab) => tab.id === "pending");
  const overview = { id: OVERVIEW, icon: "board", label: tr("workbench.overview"), badge: pending?.badge || null, tone: pending?.tone };
  const entries = [overview, ...tabs.filter((tab) => !tab.stack)];
  const shown = pickPane(tabs, pane);
  const active = entries.find((tab) => tab.id === shown) || overview;
  const [focus, setFocus] = useState(null);
  // The navigation docked on the right puts this panel on the left (CSS swaps them), so the handle widens it rightwards.
  const { side } = useSidebarLayout();
  // A module asked by id (old "pending", "plan", "requests" links): the Overview, scrolled to it.
  useEffect(() => {
    if (!pane || !modules.some((tab) => tab.id === pane)) return;
    setFocus({ id: pane, at: Date.now() });
    setPane(OVERVIEW);
  }, [pane]);
  // A tool with its own screen (the terminal) opens it at once, without a pane in between.
  const select = (id) => { const own = entries.find((tab) => tab.id === id)?.onOpen; if (own) own(); else setPane(id); return !own; };
  if (!open) {
    if (narrow) return (
      <button type="button" className="agent-chat-timeline-toggle-btn" onClick={() => setOpen(true)} aria-label={tr("workbench.show")}>
        <span className="agent-chat-timeline-open-arrow">‹</span>
        {pending?.badge ? <Badge tab={pending} /> : null}
      </button>
    );
    return (
      <nav className="agent-workbench-rail" aria-label={tr("conversation.sidePanel")}>
        {hasToggle && <button type="button" className="agent-workbench-toggle" onClick={() => setOpen(true)} title={tr("workbench.show")} aria-label={tr("workbench.show")} aria-expanded="false">
          <AppIcon name="sidebar" size={15} />
        </button>}
        {/* Without its own toggle, the panel sits under a header that already has the terminal button. */}
        {entries.filter((tab) => hasToggle || !tab.onOpen).map((tab) => (
          <button type="button" key={tab.id} data-tour={tourAnchor(tab)} className={tab.badge ? "has-badge" : ""} title={tab.label} aria-label={tab.badge ? `${tab.label} · ${tab.badge}` : tab.label} onClick={() => { if (select(tab.id)) setOpen(true); }}>
            <AppIcon name={tab.icon} size={15} />{tab.tone && <Badge tab={tab} />}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <>
      {!narrow && <ResizeHandle className="agent-workbench-resize" width={width} min={WORKBENCH_WIDTH.min} max={WORKBENCH_WIDTH.max} grow={side === "right" ? "right" : "left"} label={tr("workbench.resize")} onResize={onResize} onReset={() => onResize(defaultWorkbenchWidth())} />}
      {isTabbed && <WorkbenchTabs entries={entries} active={active} onSelect={select} />}
      {!isTabbed && (hasToggle || active.id !== OVERVIEW) && <header className="agent-workbench-head">
        {active.id === OVERVIEW ? <h2 className="nyes-title">{overview.label}</h2> : <>
          <button type="button" className="agent-workbench-toggle" onClick={() => select(OVERVIEW)} title={tr("workbench.backOverview")} aria-label={tr("workbench.backOverview")}><AppIcon name="chevron-left" size={16} /></button>
          <h2 className="nyes-title">{active.label}</h2>
        </>}
        {!narrow && hasToggle && (
          <button type="button" className="agent-workbench-toggle" onClick={() => setOpen(false)} title={tr("workbench.hide")} aria-label={tr("workbench.hide")} aria-expanded="true">
            <AppIcon name="sidebar" size={15} />
          </button>
        )}
      </header>}
      {active.id === OVERVIEW ? <Overview modules={modules} tools={entries.slice(1)} essentials={essentials} focus={focus} onSelect={select} isTabbed={isTabbed} /> : (
        <div className={`agent-workbench-body pane-${active.id}`} role={isTabbed ? "tabpanel" : "region"} id="workbench-panel" aria-label={active.label}>
          {active.render()}
        </div>
      )}
    </>
  );
}
