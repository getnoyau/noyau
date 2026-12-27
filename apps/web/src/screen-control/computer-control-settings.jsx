// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Agents: the global "Computer control" option, off by default. Not offered at all when this computer has no
// graphical session (a headless server), nor to anyone but the computer owner.
import React, { useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { ScreenHelper } from "./screen-helper.jsx";
import "./screen-control.css";

export function ComputerControlSettings({ api }) {
  const [computer, setComputer] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let isActive = true;
    api("/api/screen-control").then((reply) => { if (isActive) setComputer(reply?.computer || null); }).catch(() => {});
    return () => { isActive = false; };
  }, [api, revision]);
  async function save(enabled) {
    setError("");
    try {
      await api("/api/screen-control/enabled", { method: "PUT", body: JSON.stringify({ enabled }) });
      setComputer((current) => ({ ...current, enabled }));
    } catch (failure) {
      setError(failure.message);
    }
  }
  if (!computer || (!computer.available && !computer.enabled && !computer.hasHelperApp)) return null;
  return (
    <article data-testid="computer-control-setting">
      <span className="setting-symbol"><AppIcon name="eye" /></span>
      <div>
        <strong>{tr("screenControl.settingTitle")}</strong>
        <small>{computer.available ? tr("screenControl.warning") : computer.message}</small>
        {error && <small className="error-text" role="alert">{error}</small>}
        {computer.hasHelperApp && <ScreenHelper api={api} onChange={() => setRevision((current) => current + 1)} />}
      </div>
      <SettingSwitch checked={Boolean(computer.enabled)} onChange={save} label={tr("screenControl.settingTitle")} />
    </article>
  );
}
