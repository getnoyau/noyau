// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Agents: the global "Computer control" option, off by default. Not offered at all when this computer has no
// graphical session (a headless server), nor to anyone but the computer owner.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { Button } from "../ui/button.jsx";
import { LeftTabs } from "./left-tabs.jsx";
import { OffAgents } from "./off-agents.jsx";
import { ScreenHelper } from "./screen-helper.jsx";
import { SetupDialog } from "./setup-dialog.jsx";
import { errorKey, NEED_KEYS, needOfHelper, commandIn, unavailableKey } from "./setup-steps.js";
import { SETUP_EVENT, takeSetupRequest, useComputer } from "./setup-store.js";
import { ModeSelect, unattendedLine } from "./supervision.jsx";
import { askUnattended, reachLine } from "./unattended.jsx";
import "./screen-control.css";
import { stopKeyName } from "./stop-keys.js";

export function ComputerControlSettings({ api }) {
  const [computer, setComputer] = useState(null);
  const [tested, setTested] = useState(null);
  const testAlerts = () => api("/api/screen-control/alerts/test", { method: "POST" }).then((reply) => setTested(reply?.ok === true), () => setTested(false));
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [helper, setHelper] = useState(null);
  // Seen by the banner, which looks every few seconds: a permission given or withdrawn elsewhere.
  const seen = useComputer();
  const seenNeed = seen?.need || "";
  // Tabs closed from the card over every view.
  const seenLeft = seen?.leftTabs?.count || 0;
  const [isSetupOpen, setSetupOpen] = useState(takeSetupRequest);
  useEffect(() => {
    const open = () => { takeSetupRequest(); setSetupOpen(true); };
    window.addEventListener(SETUP_EVENT, open);
    return () => window.removeEventListener(SETUP_EVENT, open);
  }, []);
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  useEffect(() => {
    let isActive = true;
    api("/api/screen-control").then((reply) => { if (isActive) setComputer(reply?.computer || null); }).catch(() => {});
    return () => { isActive = false; };
  }, [api, revision, seenNeed, seenLeft]);
  async function save(enabled, field = "enabled") {
    setError("");
    try {
      await api(`/api/screen-control/${field === "enabled" ? "enabled" : "all-agents"}`, { method: "PUT", body: JSON.stringify({ enabled }) });
      setComputer((current) => ({ ...current, [field]: enabled }));
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  async function saveDefaultMode(mode) {
    setError("");
    try {
      await api("/api/screen-control/default-mode", { method: "PUT", body: JSON.stringify({ mode }) });
      setComputer((current) => ({ ...current, defaultMode: mode, defaultUnattended: null }));
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  async function endUnattended() {
    setError("");
    try {
      await api("/api/screen-control/unattended", { method: "DELETE" });
      refresh();
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  if (!computer || (!computer.available && !computer.enabled && !computer.hasHelperApp)) return null;
  // What the helper still misses, or why this computer cannot be controlled. Said before anything can be switched on.
  const need = computer.hasHelperApp ? needOfHelper(helper) : computer.available ? null : "unavailable";
  const isBlocked = computer.hasHelperApp ? Boolean(need) || !helper : false;
  // Only someone who wants computer control is told off about it.
  const isWanted = computer.enabled || Boolean(helper?.installed) || Boolean(computer.requests?.length);
  const blockedHint = need && <small className="computer-setup-blocked">{tr("computerSetup.blocked")}</small>;
  return (
    <>
    <article data-testid="computer-control-setting">
      <span className="setting-symbol"><AppIcon name="eye" /></span>
      <div>
        <strong>{tr("screenControl.settingTitle")}</strong>
        <small>{computer.available || computer.reason === "macos-helper" ? tr("screenControl.warning", stopKeyName()) : tr(unavailableKey(computer.reason), commandIn(computer.message))}</small>
        {need && isWanted && (
          <span className="computer-setup-missing" data-testid="computer-setup-missing">
            <small>{tr(NEED_KEYS[need])}</small>
            <button type="button" className="primary" onClick={() => setSetupOpen(true)}>{tr("computerSetup.finish")}</button>
          </span>
        )}
        {error && <small className="error-text" role="alert">{error}</small>}
        {computer.hasHelperApp && <ScreenHelper api={api} revision={`${revision} ${seenNeed}`} onChange={refresh} onState={setHelper} onInstall={() => setSetupOpen(true)} />}
      </div>
      <SettingSwitch checked={Boolean(computer.enabled)} disabled={isBlocked && !computer.enabled} onChange={(enabled) => save(enabled)} label={tr("screenControl.settingTitle")} />
    </article>
    {computer.enabled && <article data-testid="computer-control-alerts">
      <div>
        <strong>{tr("screenControl.alertsTitle")}</strong>
        <small className={tested === false || computer.alertsBroken ? "computer-setup-blocked" : ""}>{tr(tested === false || (tested === null && computer.alertsBroken) ? "screenControl.alertsBroken" : tested ? "screenControl.alertsSent" : "screenControl.alertsHint")}</small>
      </div>
      <button type="button" className="ny-btn" onClick={testAlerts} data-testid="computer-control-alerts-test">{tr("screenControl.alertsTest")}</button>
    </article>}
    <article data-testid="computer-control-all-agents">
      <span className="setting-symbol"><AppIcon name="robot" /></span>
      <div>
        <strong>{tr("screenControl.allAgentsTitle")}</strong>
        <small>{tr("screenControl.allAgentsHint")}</small>
        {!computer.allAgents && blockedHint}
      </div>
      {/* With computer control off it gives nothing; left on, it can still be turned off. */}
      <SettingSwitch checked={Boolean(computer.allAgents)} disabled={(isBlocked || !computer.enabled) && !computer.allAgents} onChange={(enabled) => save(enabled, "allAgents")} label={tr("screenControl.allAgentsTitle")} />
    </article>
    <LeftTabs api={api} leftTabs={computer.leftTabs} onChange={(leftTabs) => setComputer((current) => ({ ...current, leftTabs }))} />
    <OffAgents api={api} agents={computer.off} onChange={(sessionId) => setComputer((current) => ({ ...current, off: current.off.filter((agent) => agent.sessionId !== sessionId) }))} />
    <article data-testid="computer-control-default-mode">
      <span className="setting-symbol"><AppIcon name="eye" /></span>
      <div>
        <strong>{tr("screenControl.defaultModeTitle")}</strong>
        <small>{tr("screenControl.defaultModeAbout")}</small>
        {computer.defaultUnattended && (
          <span className="nyds-default-unattended" data-testid="screen-unattended-default">
            <small>{unattendedLine(computer.defaultUnattended)} {reachLine(computer.defaultReach)}</small>
            {computer.defaultReach.canJoin > 0 && <Button onClick={() => askUnattended({ reach: computer.defaultReach, isJoining: true, onDone: refresh })} data-testid="screen-unattended-join">{tr("screenControl.unattendedDefault.join")}</Button>}
            <Button variant="danger" onClick={endUnattended} data-testid="screen-unattended-end-all">{tr("screenControl.unattendedDefault.endAll")}</Button>
          </span>
        )}
      </div>
      <ModeSelect mode={computer.defaultMode} agent={{ reach: computer.defaultReach || { agents: 0, ownMode: 0 }, onDone: refresh }} isBusy={!computer.enabled && computer.defaultMode !== "autonomous"} onChange={saveDefaultMode} label={tr("screenControl.defaultModeTitle")} testId="screen-control-default-mode" />
    </article>
    {isSetupOpen && <SetupDialog api={api} onClose={() => { setSetupOpen(false); refresh(); }} onChange={refresh} />}
    </>
  );
}
