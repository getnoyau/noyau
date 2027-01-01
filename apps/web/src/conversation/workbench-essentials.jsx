// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { EngineLogo } from "../engine-logo.jsx";
import { LOCALE, tr } from "../i18n.js";
import { bestProviderQuota } from "../app/quotas.js";
import { useQuotaState } from "../quota-store.js";
import { quotaTone } from "../quota-tone.js";
import { QuotaStatsDialog } from "../usage-dialogs.js";
import { levelOf } from "../app/resources-math.js";
import { useGitChanges } from "./conversation-workbench.jsx";
import "./workbench-essentials.css";

const MACHINE_POLL_MS = 20_000;
const ENGINE_NAMES = { claude: "Claude", "claude-design": "Claude", codex: "Codex", antigravity: "Antigravity" };

// Processor, memory and disk of the machine; nothing for a profile that may not read them.
function useMachine(api) {
  const [machine, setMachine] = useState(null);
  useEffect(() => {
    let isMounted = true;
    const read = () => api("/api/system/resources").then((value) => { if (isMounted && value?.cpu && value?.memory) setMachine(value); }, () => {});
    void read();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void read(); }, MACHINE_POLL_MS);
    return () => { isMounted = false; clearInterval(timer); };
  }, [api]);
  return machine;
}

function Meter({ percent, tone = "normal" }) {
  return <i className={`nyes-meter is-${tone}`} aria-hidden="true"><em style={{ width: `${percent}%` }} /></i>;
}

function Row({ icon, label, note, value, meter, onClick, isOpen, title }) {
  const content = <>{icon}<span className="nyes-label">{label}{note && <small>{note}</small>}</span>{value && <b>{value}</b>}{meter}</>;
  const className = `nyes-row${meter ? " has-meter" : ""}`;
  return onClick
    ? <button type="button" className={className} title={title} aria-expanded={isOpen} onClick={onClick}>{content}</button>
    : <div className={className} title={title}>{content}</div>;
}

const clock = (at) => new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" }).format(new Date(at));

// What the reader checks without asking. Drawn anew for each agent, so that no opened detail follows to the next one;
// the machine is the same for all of them and is not read again.
export function WorkbenchEssentials(props) {
  const machine = useMachine(props.api);
  return <AgentEssentials key={props.session.id} {...props} machine={machine} />;
}

// Where the agent works, then what it uses. Each line opens its detail.
function AgentEssentials({ machine, api, session, hasGit, project, contextPercent, contextPanel, onOpenChanges, onSelect }) {
  const git = useGitChanges(api, session.id, hasGit);
  const { quotas } = useQuotaState();
  const [isQuotaOpen, setIsQuotaOpen] = useState(false);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [isMachineOpen, setIsMachineOpen] = useState(false);
  const quota = bestProviderQuota(quotas, session.assistant === "claude-design" ? "claude" : session.assistant);
  const left = quota && Number.isFinite(Number(quota.percent)) ? Math.round(Number(quota.percent)) : null;
  const { state, files, totals } = git;
  const machineRows = machine ? [["cpu", tr("resources.processor"), machine.cpu.percent], ["memory", tr("resources.memory"), machine.memory.percent], ["disk", tr("workbench.disk"), machine.disk?.percent]].filter(([, , percent]) => Number.isFinite(percent)) : [];
  const tones = { ok: "normal", idle: "normal", warn: "warning", alert: "critical" };
  return <>
    {(project || state?.repo) && <section className="nyes-section" aria-labelledby="workbench-environment">
      <h3 id="workbench-environment">{tr("workbench.environment")}</h3>
      {project && <Row icon={<AppIcon name="folder" size={15} />} label={project.name} onClick={() => onSelect("files")} title={project.rootPath} />}
      {state?.repo && <Row icon={<AppIcon name="gitBranch" size={15} />} label={state.branch} note={!state.onBase && state.base ? `→ ${state.base}` : null} onClick={() => onOpenChanges?.({})} />}
      {state?.repo && files && <Row icon={<AppIcon name="file" size={15} />} label={tr("workbench.changes")} note={files.length ? tr("workbench.filesCount", files.length) : tr("workbench.none")} value={files.length > 0 && <><i className="add">+{totals.added}</i> <i className="del">−{totals.removed}</i></>} onClick={() => onSelect("diff")} />}
    </section>}
    <section className="nyes-section" aria-labelledby="workbench-usage">
      <h3 id="workbench-usage">{tr("workbench.usage")}</h3>
      {left !== null && <Row icon={<EngineLogo id={session.assistant} size={15} />} label={ENGINE_NAMES[session.assistant] || session.assistant} note={quota.resetsAt ? tr("workbench.resetsAt", clock(quota.resetsAt)) : null} value={tr("workbench.left", left)} meter={<Meter percent={left} tone={quotaTone(left)} />} onClick={() => setIsQuotaOpen(true)} title={tr("common.seeDetailedStats")} />}
      {contextPercent !== null && contextPercent !== undefined && <Row icon={<AppIcon name="gauge" size={15} />} label={tr("common.context")} value={tr("workbench.left", Math.round(contextPercent))} meter={<Meter percent={contextPercent} tone={quotaTone(contextPercent)} />} isOpen={isContextOpen} onClick={() => setIsContextOpen((value) => !value)} />}
      {isContextOpen && <div className="nyes-detail">{contextPanel}</div>}
      {machineRows.length > 0 && <Row icon={<AppIcon name="screen" size={15} />} label={tr("common.machine")} note={tr("workbench.processorShort")} value={`${Math.round(machine.cpu.percent)} %`} meter={<Meter percent={machine.cpu.percent} tone={tones[levelOf(machine.cpu.percent)]} />} isOpen={isMachineOpen} onClick={() => setIsMachineOpen((value) => !value)} />}
      {isMachineOpen && <div className="nyes-detail">{machineRows.map(([id, label, percent]) => <Row key={id} label={label} value={`${Math.round(percent)} %`} meter={<Meter percent={percent} tone={tones[levelOf(percent)]} />} />)}</div>}
    </section>
    {isQuotaOpen && <QuotaStatsDialog api={api} onClose={() => setIsQuotaOpen(false)} />}
  </>;
}
