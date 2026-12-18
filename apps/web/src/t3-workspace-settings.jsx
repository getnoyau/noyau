// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import "./mcp-servers-settings.css";
import { api } from "./app/api.js";
import { tr } from "./i18n.js";
import { Button } from "./ui/button.jsx";
import { EmptyState } from "./ui/empty-state.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import { useThreadRowPrefs } from "./thread-row-prefs.js";
import { readKeybindings, resetKeybindings, saveKeybindingsJson } from "./keybindings.js";

export function ThreadRowAndKeybindingsSettings() {
  const [prefs, updatePrefs] = useThreadRowPrefs();
  const [kbText, setKbText] = useState(() => JSON.stringify(readKeybindings(), null, 2));
  const [kbMsg, setKbMsg] = useState("");
  const [kbErr, setKbErr] = useState("");

  function saveKb() {
    setKbErr(""); setKbMsg("");
    try {
      const saved = saveKeybindingsJson(kbText);
      setKbText(JSON.stringify(saved, null, 2));
      setKbMsg(tr("t3.keybindingsSaved"));
    } catch (err) { setKbErr(err.message); }
  }

  function resetKb() {
    setKbErr(""); setKbMsg(tr("t3.resetToDefaults"));
    setKbText(JSON.stringify(resetKeybindings(), null, 2));
  }

  return (
    <div className="mcp-settings">
      <div className="mcp-settings-head">
        <div>
          <strong>{tr("t3.threadRowDetails")}</strong>
          <small>{tr("t3.threadRowDetailsDesc")}</small>
        </div>
      </div>
      <ul className="t3-switch-rows">
        {[
          ["showEngine", tr("t3.showEngineLogo")],
          ["showPrevEngine", tr("t3.showPrevEngine")],
          ["showTime", tr("t3.showTime")],
          ["showProject", tr("t3.showProjectIcon")],
        ].map(([key, label]) => (
          <li key={key}>
            <span>{label}</span>
            <SettingSwitch checked={Boolean(prefs[key])} onChange={(value) => updatePrefs({ [key]: value })} label={label} />
          </li>
        ))}
      </ul>

      <div className="t3-divider" aria-hidden="true" />

      <div className="mcp-settings-head">
        <div>
          <strong>{tr("t3.customKeybindings")}</strong>
          <small>{tr("t3.customKeybindingsDesc")}</small>
        </div>
      </div>
      {kbErr && <p className="mcp-error" role="alert">{kbErr}</p>}
      {kbMsg && <p className="mcp-notice" role="status">{kbMsg}</p>}
      <textarea
        className="t3-kb-textarea"
        rows={8}
        value={kbText}
        onChange={(e) => setKbText(e.target.value)}
      />
      <div className="t3-actions">
        <button type="button" className="ghost" onClick={resetKb}>{tr("t3.resetDefaults")}</button>
        <button type="button" className="primary" onClick={saveKb}>{tr("common.save")}</button>
      </div>
    </div>
  );
}

export function LinearSettings() {
  const [account, setAccount] = useState(null);
  const [apiKey, setApiKey] = useState("");
  const [issues, setIssues] = useState([]);
  const [teamId, setTeamId] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () => api("/api/linear").then((res) => {
    setAccount(res?.account || null);
    if (res?.account?.teams?.[0]?.id && !teamId) setTeamId(res.account.teams[0].id);
  }).catch(() => {});

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!account) { setIssues([]); return; }
    api(`/api/linear/issues?teamId=${encodeURIComponent(teamId)}&q=${encodeURIComponent(query)}`)
      .then((res) => setIssues(res?.issues || []))
      .catch(() => {});
  }, [account, teamId, query]);

  async function connect(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await api("/api/linear", { method: "PUT", body: JSON.stringify({ apiKey }) });
      setAccount(res?.account || null);
      setApiKey("");
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function disconnect() {
    setBusy(true);
    try { await api("/api/linear", { method: "DELETE" }); setAccount(null); setIssues([]); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="mcp-settings">
      <div className="mcp-settings-head">
        <div>
          <strong>{tr("t3.linearTitle")}</strong>
          <small>{tr("t3.linearDesc")}</small>
        </div>
        {account && <button type="button" className="ghost" disabled={busy} onClick={disconnect}>{tr("t3.disconnectUser", account.viewerName)}</button>}
      </div>
      {error && <p className="mcp-error" role="alert">{error}</p>}
      {!account ? (
        <form className="mcp-form" onSubmit={connect}>
          <label>{tr("t3.linearApiKey")}
            <input type="password" required value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="lin_api_…" />
          </label>
          <div className="mcp-form-foot"><button type="submit" className="primary" disabled={busy}>{tr("t3.connectLinear")}</button></div>
        </form>
      ) : (
        <div className="mcp-form">
          <div className="mcp-form-grid">
            <label>{tr("t3.team")}
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">{tr("t3.allTeams")}</option>
                {(account.teams || []).map((t) => <option key={t.id} value={t.id}>{t.key} · {t.name}</option>)}
              </select>
            </label>
            <label>{tr("t3.searchIssues")}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("t3.filterByTitle")} />
            </label>
          </div>
          {!issues.length ? <p className="mcp-muted">{tr("t3.noMatchingLinear")}</p> : (
            <div className="mcp-table">
              {issues.slice(0, 15).map((item) => (
                <div key={item.id} className="mcp-row" style={{ gridTemplateColumns: "84px minmax(0,1fr) auto" }}>
                  <a href={item.url} target="_blank" rel="noreferrer" className="mcp-target" style={{ color: "var(--ny-accent)" }}>{item.key}</a>
                  <span className="mcp-name"><b>{item.summary}</b>{item.assignee && <small>{item.assignee}</small>}</span>
                  <span className="mcp-muted">{item.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LinkedEnvironmentsAndSimulatorsSettings() {
  const [envs, setEnvs] = useState([]);
  // null until the first answer: a skeleton, not "nothing found", while the host is scanned.
  const [sims, setSims] = useState(null);
  const [form, setForm] = useState({ name: "", url: "", token: "" });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadAll = () => {
    api("/api/environments").then((res) => setEnvs(res?.environments || [])).catch(() => {});
    // A partial answer (older server, tool missing) must not take Settings down.
    api("/api/devices/simulators").then((res) => setSims({ android: res?.android || [], avds: res?.avds || [], ios: res?.ios || [] }))
      .catch(() => setSims((current) => current || { android: [], avds: [], ios: [] }));
  };
  useEffect(() => { loadAll(); }, []);

  async function addEnv(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/environments", { method: "POST", body: JSON.stringify(form) });
      setForm({ name: "", url: "", token: "" });
      setAdding(false);
      loadAll();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function togglePin(env) {
    await api(`/api/environments/${encodeURIComponent(env.id)}`, { method: "PATCH", body: JSON.stringify({ pinned: !env.pinned }) }).catch(() => {});
    loadAll();
  }

  async function pingEnv(env) {
    setBusy(true);
    try { await api(`/api/environments/${encodeURIComponent(env.id)}/ping`, { method: "POST", body: "{}" }); loadAll(); } finally { setBusy(false); }
  }

  async function removeEnv(env) {
    await api(`/api/environments/${encodeURIComponent(env.id)}`, { method: "DELETE" }).catch(() => {});
    loadAll();
  }

  async function bootSim(kind, id) {
    setBusy(true); setError("");
    try { await api("/api/devices/simulators/boot", { method: "POST", body: JSON.stringify({ kind, id }) }); setTimeout(loadAll, 2000); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function stopSim(kind, id) {
    setBusy(true); setError("");
    try { await api("/api/devices/simulators/stop", { method: "POST", body: JSON.stringify({ kind, id }) }); setTimeout(loadAll, 1500); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="mcp-settings">
        <div className="mcp-settings-head">
          <div>
            <strong>{tr("t3.linkedEnvsTitle")}</strong>
            <small>{tr("t3.linkedEnvsDesc")}</small>
          </div>
          {/* Runners' own Link machine is the section's primary action: one primary per section (docs/ui-norms.md). */}
          <Button onClick={() => setAdding((v) => !v)}>{adding ? tr("common.cancel") : tr("t3.linkMachine")}</Button>
        </div>
        {error && <p className="mcp-error" role="alert">{error}</p>}
        {adding && (
          <form className="mcp-form" onSubmit={addEnv}>
            <div className="mcp-form-grid">
              <label>{tr("t3.machineName")}<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="workstation-1" /></label>
              <label>{tr("t3.noyauUrl")}<input required type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://192.168.1.20:4242" /></label>
              <label>{tr("t3.apiTokenOptional")}<input type="password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder="ny_…" /></label>
            </div>
            <div className="mcp-form-foot"><button type="submit" className="primary" disabled={busy}>{tr("common.save")}</button></div>
          </form>
        )}
        {!envs.length ? <p className="mcp-muted">{tr("t3.noLinkedMachines")}</p> : (
          <div className="mcp-table">
            {envs.map((env) => (
              <div key={env.id} className="mcp-row" style={{ gridTemplateColumns: "30px minmax(110px,1fr) minmax(140px,1.6fr) auto 30px" }}>
                <button type="button" className="mcp-del" title={env.pinned ? tr("common.unpin") : tr("common.pin")} onClick={() => togglePin(env)} style={{ color: env.pinned ? "var(--ny-state-waiting)" : undefined }}>★</button>
                <span className="mcp-name"><b>{env.name}</b><small>{env.lastStatus ? `${env.lastStatus}${env.lastVersion ? ` · v${env.lastVersion}` : ""}${env.lastLatencyMs != null ? ` · ${env.lastLatencyMs}ms` : ""}` : tr("t3.notChecked")}</small></span>
                <span className="mcp-target">{env.url}</span>
                <button type="button" className="ghost" disabled={busy} onClick={() => pingEnv(env)}>Ping</button>
                <button type="button" className="mcp-del" onClick={() => removeEnv(env)}>×</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mcp-settings">
        <div className="mcp-settings-head">
          <div>
            <strong>{tr("t3.simulatorsTitle")}</strong>
            <small>{tr("t3.simulatorsDesc")}</small>
          </div>
          <button type="button" className="ghost" onClick={loadAll}>{tr("common.refresh")}</button>
        </div>
        {!sims ? (
          <Skeleton kind="rows" count={2} label={tr("t3.simulatorsTitle")} />
        ) : !sims.android.length && !sims.avds.length && !sims.ios.length ? (
          <EmptyState title={tr("t3.noSimulatorsTitle")} description={tr("t3.noSimulatorsHint")} />
        ) : (
          <div className="mcp-table">
            {sims.android.map((dev) => (
              <div key={dev.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{dev.name}</b><small>Android · {dev.id} · {dev.state}</small></span>
                <span />
                {dev.emulator && <button type="button" className="ghost" disabled={busy} onClick={() => stopSim("android", dev.id)}>{tr("common.stopVerb")}</button>}
              </div>
            ))}
            {sims.avds.map((avd) => (
              <div key={avd.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{avd.name}</b><small>Android AVD</small></span>
                <span />
                <button type="button" className="ghost" disabled={busy} onClick={() => bootSim("android", avd.id)}>{tr("t3.boot")}</button>
              </div>
            ))}
            {sims.ios.slice(0, 12).map((dev) => (
              <div key={dev.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{dev.name}</b><small>iOS · {dev.runtime} · {dev.state}</small></span>
                <span />
                {dev.state === "Booted"
                  ? <button type="button" className="ghost" disabled={busy} onClick={() => stopSim("ios", dev.id)}>{tr("common.stopVerb")}</button>
                  : <button type="button" className="ghost" disabled={busy} onClick={() => bootSim("ios", dev.id)}>{tr("t3.boot")}</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
