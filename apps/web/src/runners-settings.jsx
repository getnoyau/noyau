// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./runners.css";
import { tr, LOCALE, trKey } from "./i18n.js";
import { writeClipboard } from "./copy-text.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { Button } from "./ui/button.jsx";
import { SectionActions } from "./shell/section-actions.jsx";
import { assistantItems, osLabel, resourceSummary, runnerState, secondsLeft, shareCommand } from "./runner-assistant.js";

const EVENTS = { pair: trKey("api.pairing"), connect: trKey("common.connection"), disconnect: trKey("misc.disconnection"), open: trKey("api.opened"), close: "api.closedNoun", denied: trKey("api.denied"), mcp: trKey("api.mcpTool"), revoke: trKey("misc.revocation") };
const STATES = { running: trKey("agent.launched"), installed: trKey("common.installed"), absent: trKey("common.notDetected") };
const time = (ms) => new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const bytes = (value = 0) => (value < 1024 ? `${value} o` : value < 1048576 ? `${(value / 1024).toFixed(1)} Ko` : `${(value / 1048576).toFixed(1)} Mo`);
function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return tr("common.justNow");
  if (minutes < 60) return tr("common.minAgo", minutes);
  if (minutes < 1440) return tr("common.hAgo", Math.round(minutes / 60));
  return tr("common.dAgo", Math.round(minutes / 1440));
}

function Copy({ text, label = "Copy", className = "nyr-ghost" }) {
  const [done, setDone] = useState(false);
  async function copy() { if (await writeClipboard(text)) { setDone(true); setTimeout(() => setDone(false), 1600); } }
  return <button type="button" className={className} onClick={copy}>{done ? tr("common.copied") : tr(label)}</button>;
}

function Command({ text }) {
  return <div className="nyr-code"><pre>{text}</pre><Copy text={text} /></div>;
}

function Pairing({ pairing, onClose }) {
  const [os, setOs] = useState(/Windows/i.test(typeof navigator === "undefined" ? "" : navigator.userAgent) ? "windows" : "unix");
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((value) => value + 1), 1000); return () => clearInterval(timer); }, []);
  const left = secondsLeft(pairing.expiresAt);
  return (
    <div className="nyr-pairing" role="status">
      <div className="nyr-pairing-head">
        <div>
          <strong>{tr("runners.linkMachine")}</strong>
          <small>{tr("runners.runCommandPcServerOpens")}</small>
        </div>
        <span className="nyr-code-chip" aria-label={tr("common.pairingCode")}>{pairing.code}</span>
      </div>
      <div className="nyr-tabs" role="tablist" aria-label={tr("common.system")}>
        {[["unix", trKey("api.linuxMacos")], ["windows", trKey("misc.windowsPowershell")]].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={os === id} className={os === id ? "active" : ""} onClick={() => setOs(id)}>{tr(label)}</button>)}
      </div>
      <Command text={os === "windows" ? pairing.commands.windows : pairing.commands.unix} />
      <div className="nyr-pairing-foot">
        <small className={left < 60 ? "nyr-warn" : ""}>{left ? tr("runners.singleUseCodeExpires", Math.floor(left / 60), String(left % 60).padStart(2, "0")) : tr("runners.codeExpiredCreateAnotherOne")}</small>
        <small>{tr("runners.nodeJs18NewerMust")}</small>
        <button type="button" className="nyr-ghost" onClick={onClose}>{tr("common.close")}</button>
      </div>
    </div>
  );
}

function Assistant({ runner }) {
  const items = assistantItems(runner);
  const [selected, setSelected] = useState(items.find((item) => !item.shared)?.app || items[0].app);
  const item = items.find((entry) => entry.app === selected) || items[0];
  return (
    <div className="nyr-assistant">
      <div className="nyr-apps" role="listbox" aria-label={tr("runners.softwareShare")}>
        {items.map((entry) => (
          <button key={entry.app} type="button" role="option" aria-selected={entry.app === item.app} className={`nyr-app${entry.app === item.app ? " active" : ""}`} onClick={() => setSelected(entry.app)}>
            <b>{entry.label}</b>
            <span className={`nyr-badge ${entry.shared ? "shared" : entry.state}`}>{entry.shared ? tr("common.shared") : tr(STATES[entry.state])}</span>
            <small>{tr(entry.group === "app" ? "MCP tools" : "Local model")}</small>
          </button>
        ))}
      </div>
      <div className="nyr-app-detail">
        <ol>{item.steps.map((step) => <li key={step}>{tr(step)}</li>)}</ol>
        {item.missing === "uvx" && <p className="nyr-note">{tr("runners.uvWasNotFoundMachine")}</p>}
        <Command text={shareCommand(item, runner.os)} />
        <small>{tr(item.use)} {tr("runners.runnerAnnouncesOwnWithoutRestarting")}</small>
      </div>
    </div>
  );
}

function Sharing({ runner, profiles, onSave }) {
  const sharing = runner.sharing || { mode: "private", users: [] };
  const saved = sharing.mode === "everyone" ? `everyone:${sharing.access || "write"}` : sharing.mode;
  const [choice, setChoice] = useState(saved);
  useEffect(() => { if (saved !== "private") setChoice(saved); }, [saved]);
  const others = profiles.filter((profile) => !profile.current);
  const accessOf = (id) => sharing.users?.find((entry) => entry.id === id)?.access || "";
  function choose(value) {
    setChoice(value);
    if (value.startsWith("everyone:")) onSave({ mode: "everyone", access: value.slice(9) });
    else if (value === "private") onSave({ mode: "private" });
  }
  function setUser(id, access) {
    const users = [...(sharing.users || []).filter((entry) => entry.id !== id), ...(access ? [{ id, access }] : [])];
    onSave({ mode: "users", users });
  }
  return (
    <div className="nyr-sharing">
      <label className="nyr-field">{tr("runners.whoCanUse")}
        <select value={choice} onChange={(event) => choose(event.target.value)}>
          <option value="private">{tr("runners.onlyMe")}</option>
          <option value="users">{tr("runners.chosenProfiles")}</option>
          <option value="everyone:read">{tr("runners.allProfilesReadOnly")}</option>
          <option value="everyone:write">{tr("runners.allProfilesTools")}</option>
        </select>
      </label>
      {choice === "users" && (others.length ? others.map((profile) => (
        <label key={profile.id} className="nyr-field nyr-inline">{profile.name}
          <select value={accessOf(profile.id)} onChange={(event) => setUser(profile.id, event.target.value)}>
            <option value="">{tr("runners.noAccess")}</option>
            <option value="read">{tr("common.viewVerb")}</option>
            <option value="write">{tr("runners.use")}</option>
          </select>
        </label>
      )) : <p className="nyr-empty">{tr("runners.noOtherProfileInstallation")}</p>)}
      <small>{tr("runners.viewShowsMachineUseAlso")}</small>
    </div>
  );
}

function Audit({ api, id }) {
  const [entries, setEntries] = useState(null);
  useEffect(() => { api(`/api/runners/${id}/audit`).then((data) => setEntries(data.entries || []), () => setEntries([])); }, [api, id]);
  if (!entries) return <AdminSkeleton kind="list" count={2} />;
  if (!entries.length) return <p className="nyr-empty">{tr("runners.noAccessRecorded")}</p>;
  return (
    <ol className="nyr-audit">
      {entries.slice(0, 40).map((entry, index) => (
        <li key={`${entry.at}-${index}`} className={entry.event === "denied" ? "denied" : ""}>
          <time>{time(entry.at)}</time>
          <b>{tr(EVENTS[entry.event] || entry.event)}</b>
          <span>{[entry.resource, entry.tool, entry.actor && entry.actor !== "local" ? entry.actor : null].filter(Boolean).join(" · ")}</span>
          <small>{entry.event === "close" ? `${bytes(entry.bytesIn)} ↓ ${bytes(entry.bytesOut)} ↑` : entry.detail || ""}</small>
        </li>
      ))}
    </ol>
  );
}

function RunnerCard({ api, runner, profiles, onChanged, onError }) {
  const [panel, setPanel] = useState(runner.resources.length ? null : "assistant");
  const [confirming, setConfirming] = useState(false);
  const owner = runner.access === "owner";
  const state = runnerState(runner);
  async function patch(body) {
    try { await api(`/api/runners/${runner.id}`, { method: "PATCH", body: JSON.stringify(body) }); await onChanged(); } catch (failure) { onError(failure.message); }
  }
  async function revoke() {
    if (!confirming) { setConfirming(true); return; }
    try { await api(`/api/runners/${runner.id}`, { method: "DELETE" }); await onChanged(); } catch (failure) { onError(failure.message); }
  }
  const toggle = (id) => patch({ disabled: runner.disabled.includes(id) ? runner.disabled.filter((item) => item !== id) : [...runner.disabled, id] });
  const tabs = [["assistant", trKey("misc.shareSoftware")], ...(owner ? [["sharing", trKey("common.access")], ["audit", trKey("common.log")]] : [])];
  return (
    <article className={`nyr-runner ${state.tone}`}>
      <header className="nyr-runner-head">
        <span className={`nyr-dot ${state.tone}`} aria-hidden="true" />
        <div className="nyr-runner-title">
          <strong>{runner.name}{!owner && <span className="nyr-pill">{tr(runner.access === "write" ? "Shared with you" : "Read only")}</span>}</strong>
          <small>
            {tr(state.label)}{state.since !== undefined && ` ${ago(state.since)}`}
            {runner.os && ` · ${osLabel(runner.os)} ${runner.arch || ""}`}
            {runner.version && ` · v${runner.version}`}
            {runner.online && Number.isFinite(runner.latency) && ` · ${runner.latency} ms`}
            {typeof runner.autoUpdate === "boolean" && (runner.autoUpdate
              ? <span title={tr("runners.onlyPackageSignedNoyauRelease")}>{` · ${tr("runners.signedAutoUpdate")}`}</span>
              : <span title={tr("runners.turnMachineNodeNoyauRunner")}>{` · ${tr("runners.autoUpdateOff")}`}</span>)}
          </small>
        </div>
        {owner && <button type="button" className={confirming ? "nyr-danger confirm" : "nyr-danger"} onClick={revoke} onBlur={() => setConfirming(false)}>{confirming ? tr("common.confirmRevocation") : tr("common.revoke")}</button>}
      </header>

      <ul className="nyr-resources">
        {runner.resources.length === 0 && <li className="nyr-empty">{tr("runners.nothingSharedMachineYet")}</li>}
        {runner.resources.map((resource) => {
          const summary = resourceSummary(resource, runner);
          const off = runner.disabled.includes(resource.id);
          const key = runner.keys?.[resource.id];
          const mcp = runner.mcp?.[resource.id];
          return (
            <li key={resource.id} className={off ? "off" : ""}>
              <div className="nyr-resource-main">
                <strong>{resource.label || resource.id} <span className="nyr-pill">{summary.type}</span></strong>
                <small className={!off && summary.where && resource.kind !== "mcp-stdio" ? "nyr-address" : ""}>{off ? tr("runners.disabledNoyau") : summary.where ? (resource.kind === "mcp-stdio" ? tr("runners.toolsAgents", resource.id) : summary.where) : tr("runners.availableWhenMachineOnline")}</small>
              </div>
              <div className="nyr-resource-actions">
                {!off && key && <Copy text={key} label={trKey("misc.copyKey")} />}
                {!off && mcp && <Copy text={mcp} label={trKey("misc.copyMcpUrl")} />}
                {owner && <button type="button" className={`nyr-switch${off ? "" : " on"}`} role="switch" aria-checked={!off} aria-label={tr("runners.allow", resource.label || resource.id)} onClick={() => toggle(resource.id)}><span /></button>}
              </div>
            </li>
          );
        })}
      </ul>

      {/* Panels that open and close (none open is normal): disclosure buttons, not tabs. */}
      <div className="nyr-tabs" role="group" aria-label={runner.name}>
        {tabs.map(([id, label]) => <button key={id} type="button" aria-expanded={panel === id} className={panel === id ? "active" : ""} onClick={() => setPanel(panel === id ? null : id)}>{tr(label)}</button>)}
      </div>
      {panel === "assistant" && <Assistant runner={runner} />}
      {panel === "sharing" && owner && <Sharing runner={runner} profiles={profiles} onSave={(sharing) => patch({ sharing })} />}
      {panel === "audit" && owner && <Audit api={api} id={runner.id} />}
    </article>
  );
}

export default function RunnersSettings({ api }) {
  const [runners, setRunners] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [pairing, setPairing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const known = useRef(null);

  const load = useCallback(async () => {
    try {
      const list = (await api("/api/runners")).runners || [];
      if (known.current && list.some((runner) => !known.current.has(runner.id))) setPairing(null);
      known.current = new Set(list.map((runner) => runner.id));
      setRunners(list);
      setError("");
    } catch (failure) { setError(failure.message); setRunners((current) => current || []); }
  }, [api]);

  useEffect(() => {
    void load();
    api("/api/profiles").then((data) => setProfiles((data.profiles || []).map((profile) => ({ ...profile, current: profile.id === data.activeProfileId }))), () => {});
  }, [api, load]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, pairing ? 2000 : 6000);
    return () => clearInterval(timer);
  }, [load, pairing]);

  async function createCode() {
    setBusy(true); setError("");
    try { setPairing(await api("/api/runners/codes", { method: "POST" })); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  return (
    <div className="nyr">
      {!pairing && <SectionActions><Button variant="primary" onClick={createCode} busy={busy}>{tr("runners.linkMachine")}</Button></SectionActions>}
      {error && <p className="nyr-error" role="alert">{error}</p>}
      {pairing && <Pairing pairing={pairing} onClose={() => setPairing(null)} />}
      {runners === null && <div className="panel nyr-card"><AdminSkeleton kind="list" count={2} /></div>}
      {runners?.length === 0 && !pairing && <p className="panel nyr-card nyr-empty">{tr("runners.noMachineLinkedLinkPc")}</p>}
      {runners?.length > 0 && <div className="nyr-list">
        {runners.map((runner) => <RunnerCard key={runner.id} api={api} runner={runner} profiles={profiles} onChanged={load} onError={setError} />)}
      </div>}
    </div>
  );
}
