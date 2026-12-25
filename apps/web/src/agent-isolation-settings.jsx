// SPDX-License-Identifier: AGPL-3.0-only
// Administrators only: this project's agents in the sandbox, on the machine, or as Administration > Security says.
import React, { useEffect, useState } from "react";
import { api } from "./app/api.js";
import { tr, trKey } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { StrictSandboxSettings } from "./strict-sandbox.jsx";

const UNAVAILABLE = {
  platform: trKey("admin.ownIsolationNotOnMac"),
  missing: trKey("admin.ownIsolationBubblewrapMissing"),
  "forced-off": trKey("admin.ownIsolationForcedOff"),
  "agent-user": trKey("admin.ownIsolationSeparateUser"),
};

export function AgentIsolationSettings({ project }) {
  const [mode, setMode] = useState(project.agentIsolation || "");
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api("/api/system/agent-isolation?ssh=0").then(setStatus, () => {}); }, []);

  async function choose(next) {
    setBusy(true); setError("");
    try {
      const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ agentIsolation: next || null }) });
      setMode(result.project?.agentIsolation || "");
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  // What the choice gives today; null until the general setting is known.
  const isolated = mode ? mode === "on" : status ? status.enabled : null;
  const isFolderBlocked = Boolean(status?.blockedProjects.some((item) => item.id === project.id));
  const isPossible = !status || (status.available && !isFolderBlocked);
  const hint = !status ? tr("projects.agentIsolationHint")
    : !status.available ? tr(UNAVAILABLE[status.reason] || UNAVAILABLE.missing)
      : isFolderBlocked && !isolated ? tr("projects.agentIsolationFolder")
        : isolated ? tr("projects.agentIsolationNowOn") : tr("projects.agentIsolationNowOff");
  const options = [
    { value: "", label: tr("projects.agentIsolationGeneral") },
    ...(isPossible || mode === "on" ? [{ value: "on", label: tr("projects.agentIsolationOn") }] : []),
    { value: "off", label: tr("projects.agentIsolationOff") },
  ];
  return <>
    <div className="checkbox-option project-isolation-row"><span><strong>{tr("projects.agentIsolation")}</strong><small>{hint}</small></span>
      <MenuSelect value={mode} disabled={busy || (!isPossible && !isolated && !mode)} onChange={choose} label={tr("projects.agentIsolation")} options={options} /></div>
    {!isPossible && isolated && <p className="form-error" role="alert">{tr("projects.agentIsolationStuck")}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <StrictSandboxSettings project={project} isolated={isPossible ? isolated : false} available={isPossible} />
  </>;
}
