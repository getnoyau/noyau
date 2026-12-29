// SPDX-License-Identifier: AGPL-3.0-only
// Settings, under "All my agents": who is turned off or paused, each with its switch.
import React, { useState } from "react";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { errorKey } from "./setup-steps.js";

export function OffAgents({ api, agents, onChange }) {
  const [error, setError] = useState("");
  if (!agents?.length) return null;
  async function turnOn(sessionId) {
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/screen/enabled`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
      onChange(sessionId);
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  return (
    <article data-testid="computer-control-off-agents">
      <div>
        <strong>{tr("screenControl.offAgentsTitle")}</strong>
        <small>{tr("screenControl.offAgentsHint")}</small>
        {error && <small className="error-text" role="alert">{error}</small>}
        <ul className="screen-off-agents">
          {agents.map(({ sessionId, name, paused }) => (
            <li key={sessionId}>
              <span><b>{name || tr("common.agent")}</b><small>{tr(paused ? "screenControl.offAgentPaused" : "screenControl.offAgentOff")}</small></span>
              <SettingSwitch checked={false} onChange={() => turnOn(sessionId)} label={name || tr("common.agent")} />
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
