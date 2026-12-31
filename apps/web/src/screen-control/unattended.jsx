// SPDX-License-Identifier: AGPL-3.0-only
// "Full autonomy (unsafe)": the one window that turns it on, after saying what will no longer be asked, and the summary of
// what an agent did without asking, once it has let the screen go.
import React, { useState, useSyncExternalStore } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trCount } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { IconButton } from "../ui/icon-button.jsx";
import { Modal } from "../ui/modal.jsx";
import { Segmented } from "../ui/segmented.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";
import { kindKey, openScreenPane } from "./screen-steps.js";
import { errorKey } from "./setup-steps.js";
import { publishComputer, useComputer } from "./setup-store.js";
import "./screen-control.css";

const WAIVED = ["screenControl.unattended.deletes", "screenControl.unattended.publishes", "screenControl.unattended.signsIn", "screenControl.unattended.accepts", "screenControl.unattended.system"];

// Asked from the banner, the live view or the agent's settings. The window lives apart from them: the banner goes when the
// agent asks something or lets the screen go, and the choice must not go with it.
let asked = null;
const listeners = new Set();
const publish = (next) => { asked = next; listeners.forEach((listener) => listener()); };
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

/** agent: { sessionId, name, onDone }, or { reach, onDone } for the default mode of all the agents, with
 * isJoining for those that have a mode of their own; reach: { agents, ownMode, canJoin }. */
export const askUnattended = (agent) => publish(agent);

export function UnattendedHost({ api }) {
  const agent = useSyncExternalStore(subscribe, () => asked, () => null);
  return agent && <UnattendedDialog key={agent.sessionId || "default"} api={api} agent={agent} onClose={() => publish(null)} />;
}

/** How many agents the default reaches, and how many keep a mode of their own. */
export function reachLine({ agents, ownMode }) {
  const covered = trCount(agents, "screenControl.unattendedDefault.reachOne", "screenControl.unattendedDefault.reachMany");
  return ownMode ? `${covered} ${trCount(ownMode, "screenControl.unattendedDefault.ownOne", "screenControl.unattendedDefault.ownMany")}` : covered;
}

function UnattendedDialog({ api, agent, onClose }) {
  const [duration, setDuration] = useState("1h");
  const [isPaying, setIsPaying] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const { reach, isJoining = false } = agent;
  const count = reach?.canJoin || 0;
  const name = agent.name || tr("common.agent");
  async function confirm() {
    setIsBusy(true);
    setError("");
    try {
      if (isJoining) await api("/api/screen-control/unattended/join", { method: "POST", body: JSON.stringify({ confirmed: true }) });
      const [path, choice] = reach ? ["/api/screen-control/unattended", {}] : [`/api/sessions/${encodeURIComponent(agent.sessionId)}/screen/unattended`, { pays: isPaying }];
      if (!isJoining) await api(path, { method: "PUT", body: JSON.stringify({ confirmed: true, duration, ...choice }) });
      agent.onDone?.();
      onClose();
    } catch (failure) {
      setError(tr(errorKey(failure)));
      setIsBusy(false);
    }
  }
  return (
    <Modal role="alertdialog" size="md" onClose={onClose} dismissible={!isBusy} title={isJoining ? trCount(count, "screenControl.unattendedDefault.joinTitleOne", "screenControl.unattendedDefault.joinTitleMany") : reach ? tr("screenControl.unattendedDefault.title") : tr("screenControl.unattended.title", name)} description={isJoining ? tr("screenControl.unattendedDefault.joinIntro") : reach ? tr("screenControl.unattendedDefault.intro") : tr("screenControl.unattended.intro", name)} className="nyds-unattended" bodyClassName="nyds-unattended-body"
      actions={[{ label: tr("common.cancel"), onClick: onClose, disabled: isBusy }, { label: tr("screenControl.unattended.confirm"), variant: "danger", onClick: confirm, busy: isBusy, disabled: isBusy, "data-testid": "screen-unattended-confirm" }]}>
      <ul className="nyds-unattended-list">{WAIVED.map((key) => <li key={key}>{tr(key)}</li>)}</ul>
      <Banner tone="warning" title={tr("screenControl.unattended.riskTitle")}>{tr(reach ? "screenControl.unattendedDefault.risk" : "screenControl.unattended.risk")}</Banner>
      {reach && !isJoining && <p className="nyds-unattended-kept" data-testid="screen-unattended-reach">{reachLine(reach)}</p>}
      {!isJoining && <div className="nyds-unattended-choices">
        <SettingsRow label={tr("screenControl.unattended.duration")}>
          <Segmented label={tr("screenControl.unattended.duration")} value={duration} onChange={setDuration}
            options={[{ value: "1h", label: tr("screenControl.unattended.oneHour") }, { value: "8h", label: tr("screenControl.unattended.eightHours") }, { value: "until-off", label: tr("screenControl.unattended.untilOff") }]} />
        </SettingsRow>
        {!reach && <SettingsRow label={tr("screenControl.unattended.pays")} hint={tr(isPaying ? "screenControl.unattended.paysHintOn" : "screenControl.unattended.paysHint")}>
          <Switch checked={isPaying} onChange={setIsPaying} label={tr("screenControl.unattended.pays")} data-testid="screen-unattended-pays" />
        </SettingsRow>}
      </div>}
      <p className="nyds-unattended-kept">{tr(isJoining ? "screenControl.unattendedDefault.joinKept" : reach ? "screenControl.unattendedDefault.kept" : "screenControl.unattended.kept")}</p>
      {/* On a phone the choices fill the window: the reason must not stay under its edge. */}
      {error && <div ref={(node) => node?.scrollIntoView({ block: "nearest" })}><Banner tone="error">{error}</Banner></div>}
    </Modal>
  );
}

/** What this agent did without asking and the person has not closed yet, or null. */
export const useUnasked = (sessionId) => useComputer()?.unasked?.find((item) => item.sessionId === sessionId) || null;

export function UnaskedCard({ api, sessionId }) {
  const computer = useComputer();
  const done = useUnasked(sessionId);
  const [error, setError] = useState("");
  if (!done) return null;
  const count = trCount(done.count, "screenControl.unasked.one", "screenControl.unasked.many");
  const kinds = Object.entries(done.kinds).map(([kind, times]) => tr(`screenControl.unasked.${kindKey(kind)}`, times)).join(" · ");
  async function close() {
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/screen/hide-unasked`, { method: "POST" });
      publishComputer({ ...computer, unasked: computer.unasked.filter((item) => item.sessionId !== sessionId) });
    } catch (failure) {
      setError(tr(errorKey(failure)));
    }
  }
  return (
    <aside className="nyds-unasked" data-testid="screen-unasked-card">
      <div className="nyds-unasked-line">
        <button type="button" className="nyds-unasked-open" title={`${count} · ${kinds}`} onClick={openScreenPane} data-testid="screen-unasked-log">
          <strong>{count}</strong>
          <small>{kinds}</small>
          <span className="nyds-unasked-log">{tr("screenControl.unasked.log")}</span>
          <AppIcon name="chevron" size={14} />
        </button>
        <IconButton label={tr("common.close")} onClick={close} data-testid="screen-unasked-close"><AppIcon name="close" size={14} /></IconButton>
      </div>
      {error && <small className="error-text" role="alert">{error}</small>}
    </aside>
  );
}
