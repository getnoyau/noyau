// SPDX-License-Identifier: AGPL-3.0-only
// A playbook run's agents in their mission browser: an ask (captcha, code, sign-in) is answered from the run itself.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { BrowserAskCard } from "./conversation/browser-ask-card.jsx";
import { Skeleton } from "./ui/skeleton.jsx";

const MissionBrowserPanel = React.lazy(() => import("./mission-browser/mission-browser-panel.jsx").then((module) => ({ default: module.MissionBrowserPanel })));

const POLL_MS = 4000;
// Same width as the mission browser's own phone layout.
const PHONE_QUERY = "(max-width: 640px)";
const isPhone = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");

// Polls the run's agents with their browser and the ask each one waits on, pinned to its step.
export function useRunBrowsers({ api, base, enabled }) {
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
  }, [api, base, enabled]);
  return agents;
}

function AgentBrowser({ api, project, agent, wantsPane }) {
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
  const label = pick(agent.title) || agent.name || tr("common.agent");
  const session = { id: agent.sessionId, projectId: project.id, projectName: project.name };
  return <section className={`pb-browser${agent.ask ? " is-asking" : ""}`} aria-label={tr("playbooks.agentBrowser", label)} data-testid="playbook-run-browser">
    <header className="pb-browser-head">
      <span className="pb-browser-title"><AppIcon name="globe" size={14} /><strong>{label}</strong>{agent.ask && <span className="pb-chip is-waiting">{tr("playbooks.waitingYou")}</span>}</span>
      {/* With an ask and the pane closed, the card's own button opens it. */}
      {!(agent.ask && !isPaneOpen) && <button type="button" className="ghost" onClick={() => setIsPaneOpen(!isPaneOpen)} aria-expanded={isPaneOpen} data-testid="playbook-run-browser-toggle">
        <AppIcon name={isPaneOpen ? "close" : "eye"} size={14} />{isPaneOpen ? tr("playbooks.hideBrowser") : tr("playbooks.showBrowser")}
      </button>}
    </header>
    {/* The open pane carries the same ask with Done / hand back: the card is for the closed pane. */}
    {agent.ask && !isPaneOpen && <BrowserAskCard ask={agent.ask} api={api} sessionId={agent.sessionId} onOpen={() => setIsPaneOpen(true)} />}
    {isPaneOpen && <div className="pb-browser-pane">
      <React.Suspense fallback={<Skeleton kind="panel" count={1} label={tr("common.loading")} />}>
        <MissionBrowserPanel session={session} api={api} />
      </React.Suspense>
    </div>}
  </section>;
}

export function RunBrowsers({ api, project, agents, focusBrowser = false }) {
  const shown = agents.filter((agent) => agent.ask || agent.open);
  if (!shown.length) return null;
  return <div className="pb-browsers">
    {shown.map((agent) => <AgentBrowser key={agent.sessionId} api={api} project={project} agent={agent} wantsPane={focusBrowser && Boolean(agent.ask)} />)}
  </div>;
}
