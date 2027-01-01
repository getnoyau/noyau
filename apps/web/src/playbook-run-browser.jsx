// SPDX-License-Identifier: AGPL-3.0-only
// A playbook run's agents in their mission browser: an ask (captcha, code, sign-in) is answered from the run itself.
import React, { useEffect, useState } from "react";
import { lazyPart } from "./lazy-component.jsx";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { BrowserAskCard } from "./conversation/browser-ask-card.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import { AgentLive, agentPhase, openConversation } from "./playbook-run-agent-live.jsx";

const MissionBrowserPanel = lazyPart(() => import("./mission-browser/mission-browser-panel.jsx").then((module) => ({ default: module.MissionBrowserPanel })));

const ScreenPanel = lazyPart(() => import("./screen-control/screen-panel.jsx").then((module) => ({ default: module.ScreenPanel })));

const POLL_MS = 4000;
// Same width as the mission browser's own phone layout.
const PHONE_QUERY = "(max-width: 640px)";
const isPhone = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");

const ACTIVITY = {
  navigate: "playbooks.activityNavigate", open: "playbooks.activityNavigate", click: "playbooks.activityClick", type: "playbooks.activityType",
  paste: "playbooks.activityType", press: "playbooks.activityPress", scroll: "playbooks.activityScroll", "fill-secret": "playbooks.activityFillSecret",
  upload: "playbooks.activityUpload", read: "playbooks.activityRead",
};
const siteOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

// One short line on what the agent does now, in the founder's language: never what was typed.
export function activityLine(agent) {
  if (agent.takenOver) return tr("playbooks.activityAgentWaits");
  if (agent.ask) return tr("playbooks.activityAsk");
  if (agent.screen) return tr(agent.screen.controller === "user" ? "playbooks.activityAgentWaits" : "screenControl.agentDrives");
  const site = siteOf(agent.activity?.url || agent.page?.url || "");
  const key = ACTIVITY[agent.activity?.action] || (site ? "playbooks.activityRead" : "");
  if (!key) return "";
  const text = tr(key, site || agent.page?.title || "");
  return agent.activity?.actor === "user" ? tr("playbooks.activityYou", text) : text;
}

// Polls the run's agents with their browser and the ask each one waits on, pinned to its step.
// refresh: bump it to read them again at once (a take-over, a hand-back).
export function useRunBrowsers({ api, base, enabled, refresh = 0 }) {
  const [agents, setAgents] = useState([]);
  useEffect(() => {
    if (!enabled) { setAgents([]); return undefined; }
    let isAlive = true;
    let timer = null;
    const load = () => api(`${base}/browser`)
      .then((reply) => { if (isAlive) setAgents(Array.isArray(reply?.agents) ? reply.agents : []); })
      .catch(() => {})
      .finally(() => { if (isAlive) timer = setTimeout(load, POLL_MS); });
    load();
    return () => { isAlive = false; clearTimeout(timer); };
  }, [api, base, enabled, refresh]);
  return agents;
}

function AgentBrowser({ api, project, agent, wantsPane, onChanged, onNudge, nudging = false }) {
  // A desktop shows the live page at once; a phone opens it from the ask card, in full screen.
  const [isPaneOpen, setIsPaneOpen] = useState(() => wantsPane || !isPhone());
  useEffect(() => { if (wantsPane) setIsPaneOpen(true); }, [wantsPane]);
  // Handed back on a phone: the narrow pane folds away, the run is what the founder came back to.
  const askId = agent.ask?.id || "";
  useEffect(() => { if (!askId && isPhone()) setIsPaneOpen(false); }, [askId]);
  useEffect(() => {
    if (!isPhone()) return undefined;
    const close = () => setIsPaneOpen(false);
    window.addEventListener("noyau:close-timeline", close);
    return () => window.removeEventListener("noyau:close-timeline", close);
  }, []);
  // The founder's own take-over shows at once; the next poll confirms it.
  const [held, setHeld] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { if (held !== null && held === Boolean(agent.takenOver)) setHeld(null); }, [held, agent.takenOver]);
  const takenOver = held ?? Boolean(agent.takenOver);
  const label = pick(agent.title) || agent.name || tr("common.agent");
  const session = { id: agent.sessionId, projectId: project.id, projectName: project.name };
  const browserApi = (path, body) => api(`/api/sessions/${encodeURIComponent(agent.sessionId)}/browser/${path}`, { method: "POST", body: JSON.stringify(body || {}) });
  async function setControl(controller) {
    setError("");
    try { await browserApi("control", { controller }); setHeld(controller === "user"); onChanged?.(); } catch (failure) { setError(failure.message); }
  }
  const seeInChrome = agent.inChrome ? () => browserApi("focus").catch((failure) => setError(failure.message)) : null;
  const activity = { ...agent, takenOver };
  const line = activityLine(activity);
  // On the real screen the agent left its browser: the pane shows what it looks at now.
  const hasView = Boolean(agent.open || agent.screen);
  // The pane has its own take-over button; the header carries it while the pane is closed (a phone, most of the time).
  const canDrive = agent.open && !agent.screen && !agent.ask && !isPaneOpen;
  const phase = agentPhase({ ...agent, takenOver });
  return <section className={`pb-browser${agent.ask ? " is-asking" : ""}${takenOver ? " is-held" : ""}`} aria-label={tr("playbooks.agentBrowser", label)} data-testid="playbook-run-browser" data-phase={phase.id} data-session={agent.sessionId}>
    <header className="pb-browser-head">
      <span className="pb-browser-title"><AppIcon name="robot" size={14} /><strong>{label}</strong>
        <span className={`pb-chip pb-phase is-${phase.id}`} data-testid={takenOver ? "playbook-run-browser-held" : "playbook-agent-phase"}>{phase.id === "working" && <i className="tool-chip-spin" aria-hidden="true" />}{phase.label}</span>
      </span>
      <span className="pb-browser-actions">
        {onNudge && ["idle", "error"].includes(phase.id) && <button type="button" className="primary" disabled={nudging} aria-busy={nudging} onClick={() => onNudge(agent)} data-testid="playbook-agent-nudge"><AppIcon name="play" size={14} />{tr("playbooks.resumeAgent")}</button>}
        <button type="button" className="ghost" onClick={() => openConversation(agent.sessionId)} data-testid="playbook-agent-open"><AppIcon name="chat" size={14} />{tr("playbooks.openConversation")}</button>
        {canDrive && <button type="button" className={takenOver ? "primary" : "ghost"} onClick={() => setControl(takenOver ? "agent" : "user")} data-testid="playbook-run-browser-control">
          <AppIcon name={takenOver ? "robot" : "edit"} size={14} />{takenOver ? tr("playbooks.handBackResume") : tr("missionBrowser.takeOver")}
        </button>}
        {seeInChrome && !agent.ask && <button type="button" className="ghost" onClick={seeInChrome} data-testid="playbook-run-browser-chrome"><AppIcon name="external" size={14} />{tr("playbooks.seeInChrome")}</button>}
        {/* With an ask and the pane closed, the card's own button opens it. */}
        {hasView && !(agent.ask && !isPaneOpen) && <button type="button" className="ghost" onClick={() => setIsPaneOpen(!isPaneOpen)} aria-expanded={isPaneOpen} data-testid="playbook-run-browser-toggle">
          <AppIcon name={isPaneOpen ? "close" : "eye"} size={14} />{tr(agent.screen ? (isPaneOpen ? "screenControl.hideScreen" : "screenControl.openScreen") : isPaneOpen ? "playbooks.hideBrowser" : "playbooks.showBrowser")}
        </button>}
      </span>
    </header>
    {agent.approval?.site && (isPaneOpen || !agent.ask) && <p className="pb-agent-todo pb-agent-allow" data-testid="playbook-agent-allow">
      <AppIcon name="lock" size={12} /><span>{tr("playbooks.siteNeedsOk", agent.approval.site.replace(/^https?:\/\//, ""))}</span>
      <button type="button" className="primary" onClick={() => browserApi("allow", { site: agent.approval.site }).then(() => onChanged?.()).catch((failure) => setError(failure.message))}>{tr("playbooks.allowSite")}</button>
    </p>}
    {phase.id === "waiting" && phase.todo && !agent.ask && <p className="pb-agent-todo" data-testid="playbook-agent-todo"><AppIcon name="bell" size={12} /><span>{phase.todo}</span></p>}
    <AgentLive api={api} agent={agent} />
    {line && hasView && <p className="pb-browser-activity" title={agent.page?.url || ""} aria-live="polite" data-testid="playbook-run-browser-activity">{line}</p>}
    {error && <p className="pb-error" role="alert">{error}</p>}
    {/* The open pane carries the same ask with Done / hand back: the card is for the closed pane. */}
    {agent.ask && !isPaneOpen && <BrowserAskCard ask={agent.ask} api={api} sessionId={agent.sessionId} onOpen={() => setIsPaneOpen(true)} onChrome={seeInChrome} />}
    {isPaneOpen && hasView && <div className="pb-browser-pane">
      <React.Suspense fallback={<Skeleton kind="panel" count={1} label={tr("common.loading")} />}>
        {agent.screen ? <ScreenPanel session={session} api={api} /> : <MissionBrowserPanel session={session} api={api} />}
      </React.Suspense>
    </div>}
  </section>;
}

// onNudge(agent): asks an idle agent to pick the run back up (absent while the run is paused).
export function RunBrowsers({ api, project, agents, focusBrowser = false, onChanged, onNudge, nudging = false }) {
  const shown = agents;
  if (!shown.length) return null;
  return <div className="pb-browsers">
    {shown.map((agent) => <AgentBrowser key={agent.sessionId} api={api} project={project} agent={agent} wantsPane={focusBrowser && Boolean(agent.ask)} onChanged={onChanged} onNudge={onNudge} nudging={nudging} />)}
  </div>;
}
