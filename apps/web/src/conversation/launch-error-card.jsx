// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { launchErrorReason } from "./launch-error.js";

// The agent's CLI died at launch: why, and for an administrator the one action that fixes it.
export function LaunchErrorCard({ session, api }) {
  const { engine, message, at } = session.agentStatus.launchError;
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

  if (!repair) return <p className="agent-chat-error agent-launch-error" role="alert">{tr("agent.launchFailed", engine, message)}</p>;
  if (phase === "repaired") return <Banner tone="success" className="agent-launch-error" title={tr("agent.engineRepaired", repair.label)}>{tr(session.canEdit !== false ? "agent.engineRepairedAgentRestarted" : "agent.engineRepairedRestartAgent")}</Banner>;
  return <Banner tone="error" className="agent-launch-error" title={tr("agent.engineFailedToStart", repair.label)}
    action={<Button variant="primary" busy={phase === "repairing"} onClick={run}>{tr(phase === "repairing" ? "agent.repairingEngine" : "agent.repairEngine")}</Button>}>
    {error || launchErrorReason(message)}
  </Banner>;
}
