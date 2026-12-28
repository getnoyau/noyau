// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { assistantMeta } from "../app/engines.js";
import { tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { launchErrorReason } from "./launch-error.js";

// The agent has no CLI running: why, and what can be done about it.
export function LaunchErrorCard({ session, api, engines = [], onEngineSwitch }) {
  return session.agentStatus.launchError.code === "engine_not_installed"
    ? <MissingEngine session={session} api={api} engines={engines} onEngineSwitch={onEngineSwitch} />
    : <FailedEngine session={session} api={api} />;
}

// The CLI is not on this computer: the agent is kept, to be installed for or moved to another engine.
function MissingEngine({ session, api, engines, onEngineSwitch }) {
  const { engine } = session.agentStatus.launchError;
  const id = engine === "claude-design" ? "claude" : engine;
  const label = assistantMeta[engine]?.label || engine;
  const [canInstall, setCanInstall] = useState(false);
  // Only an administrator may install: anyone else is refused the install state.
  useEffect(() => {
    let current = true;
    api(`/api/setup/agents/${encodeURIComponent(id)}/install`).then(() => { if (current) setCanInstall(true); }).catch(() => { if (current) setCanInstall(false); });
    return () => { current = false; };
  }, [session.id, id]);
  const others = onEngineSwitch ? engines.filter((item) => item.id !== session.assistant && item.id !== id) : [];
  const actions = <>
    {canInstall && <Button variant="primary" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("noyau:open-setup", { detail: { step: "accounts" } }))}>{tr("agent.installEngine", label)}</Button>}
    {others.map((item) => <Button key={item.id} size="sm" onClick={() => onEngineSwitch(item.id)}>{tr("agent.continueWithEngine", item.label)}</Button>)}
  </>;
  return <Banner tone="error" className="agent-launch-error" title={tr("agent.engineMissing", label)} action={canInstall || others.length ? actions : null}>{tr("agent.engineMissingKept")}</Banner>;
}

// The CLI died at launch: why, and for an administrator the one action that fixes it.
function FailedEngine({ session, api }) {
  const { engine, message, at, lines } = session.agentStatus.launchError;
  const [repair, setRepair] = useState(null);
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState("");
  const path = `/api/engines/${encodeURIComponent(engine)}/repair`;
  useEffect(() => {
    let current = true;
    setPhase("idle"); setError("");
    api(path).then((result) => { if (current) setRepair(result?.repairable ? result : null); }).catch(() => { if (current) setRepair(null); });
    return () => { current = false; };
  }, [session.id, path, at]);

  async function run() {
    setPhase("repairing"); setError("");
    try {
      await api(path, { method: "POST", body: "{}" });
      if (session.canEdit !== false) await api(`/api/sessions/${encodeURIComponent(session.id)}/restart`, { method: "POST", body: "{}" });
      setPhase("repaired");
      window.dispatchEvent(new Event("noyau:engines-changed"));
    } catch (reason) { setError(reason.message); setPhase("idle"); }
  }

  const output = lines?.length ? <details className="agent-launch-output"><summary>{tr("agent.lastOutput")}</summary><pre>{lines.join("\n")}</pre></details> : null;
  if (!repair) return <><p className="agent-chat-error agent-launch-error" role="alert">{tr("agent.launchFailed", engine, message)}</p>{output}</>;
  if (phase === "repaired") return <Banner tone="success" className="agent-launch-error" title={tr("agent.engineRepaired", repair.label)}>{tr(session.canEdit !== false ? "agent.engineRepairedAgentRestarted" : "agent.engineRepairedRestartAgent")}</Banner>;
  return <><Banner tone="error" className="agent-launch-error" title={tr("agent.engineFailedToStart", repair.label)}
    action={<Button variant="primary" busy={phase === "repairing"} onClick={run}>{tr(phase === "repairing" ? "agent.repairingEngine" : "agent.repairEngine")}</Button>}>
    {error || launchErrorReason(message)}
  </Banner>{output}</>;
}
