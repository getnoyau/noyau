// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Agents: the global "Computer control" option, off by default. Not offered at all when this computer has no
// graphical session (a headless server), nor to anyone but the computer owner.
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { ScreenHelper } from "./screen-helper.jsx";
import { ModeSelect } from "./supervision.jsx";
import "./screen-control.css";
import { stopKeyName } from "./stop-keys.js";

export function ComputerControlSettings({ api }) {
  const [computer, setComputer] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let isActive = true;
    api("/api/screen-control").then((reply) => { if (isActive) setComputer(reply?.computer || null); }).catch(() => {});
    return () => { isActive = false; };
  }, [api, revision]);
  async function save(enabled, field = "enabled") {
    setError("");
    try {
      await api(`/api/screen-control/${field === "enabled" ? "enabled" : "all-agents"}`, { method: "PUT", body: JSON.stringify({ enabled }) });
      setComputer((current) => ({ ...current, [field]: enabled }));
    } catch (failure) {
      setError(failure.message);
    }
  }
  async function saveDefaultMode(mode) {
    setError("");
    try {
      await api("/api/screen-control/default-mode", { method: "PUT", body: JSON.stringify({ mode }) });
      setComputer((current) => ({ ...current, defaultMode: mode }));
    } catch (failure) {
      setError(failure.message);
    }
  }
  if (!computer || (!computer.available && !computer.enabled && !computer.hasHelperApp)) return null;
  return (
    <>
    <article data-testid="computer-control-setting">
      <span className="setting-symbol"><AppIcon name="eye" /></span>
      <div>
        <strong>{tr("screenControl.settingTitle")}</strong>
        <small>{computer.available ? tr("screenControl.warning", stopKeyName()) : computer.message}</small>
        {error && <small className="error-text" role="alert">{error}</small>}
        {computer.hasHelperApp && <ScreenHelper api={api} onChange={() => setRevision((current) => current + 1)} />}
      </div>
      <SettingSwitch checked={Boolean(computer.enabled)} onChange={(enabled) => save(enabled)} label={tr("screenControl.settingTitle")} />
    </article>
    <article data-testid="computer-control-all-agents">
      <span className="setting-symbol"><AppIcon name="robot" /></span>
      <div>
        <strong>{tr("screenControl.allAgentsTitle")}</strong>
        <small>{tr("screenControl.allAgentsHint")}</small>
      </div>
      {/* With computer control off it gives nothing; left on, it can still be turned off. */}
      <SettingSwitch checked={Boolean(computer.allAgents)} disabled={!computer.enabled && !computer.allAgents} onChange={(enabled) => save(enabled, "allAgents")} label={tr("screenControl.allAgentsTitle")} />
    </article>
    <article data-testid="computer-control-default-mode">
      <span className="setting-symbol"><AppIcon name="eye" /></span>
      <div>
        <strong>{tr("screenControl.defaultModeTitle")}</strong>
        <small>{tr("screenControl.defaultModeHint")}</small>
      </div>
      <ModeSelect mode={computer.defaultMode} isBusy={!computer.enabled && computer.defaultMode !== "autonomous"} onChange={saveDefaultMode} label={tr("screenControl.defaultModeTitle")} testId="screen-control-default-mode" />
    </article>
    </>
  );
}
