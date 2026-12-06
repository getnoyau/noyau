// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { api } from "./app/api.js";
import { tr } from "./i18n.js";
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
      setKbMsg("Keybindings saved.");
    } catch (err) { setKbErr(err.message); }
  }

  function resetKb() {
    setKbErr(""); setKbMsg("Reset to defaults.");
    setKbText(JSON.stringify(resetKeybindings(), null, 2));
  }

  return (
    <div className="mcp-settings">
      <div className="mcp-settings-head">
        <div>
          <strong>Thread row details (Desktop &amp; Mobile)</strong>
          <small>Choose which indicators appear on agent rows across the sidebar and mobile list.</small>
        </div>
      </div>
      <div className="mcp-form-grid">
        {[
          ["showEngine", "Show engine logo"],
          ["showPrevEngine", "Show previous engine stack"],
          ["showTime", "Show activity / wake time"],
          ["showProject", "Show project icon in flat lanes"],
        ].map(([key, label]) => (
          <label key={key} className="mcp-check">
            <input type="checkbox" checked={Boolean(prefs[key])} onChange={(e) => updatePrefs({ [key]: e.target.checked })} />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="mcp-settings-head" style={{ marginTop: 8 }}>
        <div>
          <strong>Custom keybindings (keybindings.json)</strong>
          <small>Customize keyboard shortcuts including send-and-next-thread (default: mod+alt+enter).</small>
        </div>
      </div>
      {kbErr && <p className="mcp-error" role="alert">{kbErr}</p>}
      {kbMsg && <p className="mcp-notice" role="status">{kbMsg}</p>}
      <textarea
        rows={8}
        value={kbText}
        onChange={(e) => setKbText(e.target.value)}
        style={{ width: "100%", fontFamily: "var(--ny-font-mono, monospace)", fontSize: 12, padding: 10, borderRadius: 8, border: "1px solid var(--ny-border-subtle, var(--line))", background: "var(--ny-canvas, transparent)", color: "var(--ny-text, var(--text))" }}
      />
      <div className="mcp-settings-actions">
        <button type="button" className="ghost" onClick={resetKb}>Reset defaults</button>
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
          <strong>Linear Issue Tracker</strong>
          <small>Connect Linear alongside Jira to browse, search, and manage issues directly in Noyau.</small>
        </div>
        {account && <button type="button" className="ghost" disabled={busy} onClick={disconnect}>Disconnect ({account.viewerName})</button>}
      </div>
      {error && <p className="mcp-error" role="alert">{error}</p>}
      {!account ? (
        <form className="mcp-form" onSubmit={connect}>
          <label>Linear API key (sealed on server)
            <input type="password" required value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="lin_api_…" />
          </label>
          <div className="mcp-form-foot"><button type="submit" className="primary" disabled={busy}>Connect Linear</button></div>
        </form>
      ) : (
        <div className="mcp-form">
          <div className="mcp-form-grid">
            <label>Team
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">All teams</option>
                {(account.teams || []).map((t) => <option key={t.id} value={t.id}>{t.key} · {t.name}</option>)}
              </select>
            </label>
            <label>Search issues
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by title…" />
            </label>
          </div>
          {!issues.length ? <p className="mcp-muted">No matching Linear issues.</p> : (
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
  const [sims, setSims] = useState({ android: [], avds: [], ios: [] });
  const [form, setForm] = useState({ name: "", url: "", token: "" });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadAll = () => {
    api("/api/environments").then((res) => setEnvs(res?.environments || [])).catch(() => {});
    // A partial answer (older server, tool missing) must not take Settings down.
    api("/api/devices/simulators").then((res) => setSims({ android: res?.android || [], avds: res?.avds || [], ios: res?.ios || [] })).catch(() => {});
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
            <strong>Linked Environments (Multi-machine)</strong>
            <small>Connect other Noyau servers, pin favorite machines, monitor health, and hand off threads across machines.</small>
          </div>
          <button type="button" className="primary" onClick={() => setAdding((v) => !v)}>{adding ? tr("common.cancel") : "Link machine"}</button>
        </div>
        {error && <p className="mcp-error" role="alert">{error}</p>}
        {adding && (
          <form className="mcp-form" onSubmit={addEnv}>
            <div className="mcp-form-grid">
              <label>Machine name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="workstation-1" /></label>
              <label>Noyau URL<input required type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://192.168.1.20:4242" /></label>
              <label>API token (optional)<input type="password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder="ny_…" /></label>
            </div>
            <div className="mcp-form-foot"><button type="submit" className="primary" disabled={busy}>{tr("common.save")}</button></div>
          </form>
        )}
        {!envs.length ? <p className="mcp-muted">No linked Noyau machines yet.</p> : (
          <div className="mcp-table">
            {envs.map((env) => (
              <div key={env.id} className="mcp-row" style={{ gridTemplateColumns: "30px minmax(110px,1fr) minmax(140px,1.6fr) auto 30px" }}>
                <button type="button" className="mcp-del" title={env.pinned ? "Unpin" : "Pin favorite"} onClick={() => togglePin(env)} style={{ color: env.pinned ? "var(--ny-state-waiting)" : undefined }}>★</button>
                <span className="mcp-name"><b>{env.name}</b><small>{env.lastStatus ? `${env.lastStatus}${env.lastVersion ? ` · v${env.lastVersion}` : ""}${env.lastLatencyMs != null ? ` · ${env.lastLatencyMs}ms` : ""}` : "Not checked"}</small></span>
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
            <strong>Mobile Simulators &amp; Devices (ADB / AVD / iOS)</strong>
            <small>Boot or stop Android emulators and iOS simulators connected to this server.</small>
          </div>
          <button type="button" className="ghost" onClick={loadAll}>Refresh</button>
        </div>
        {!sims.android.length && !sims.avds.length && !sims.ios.length ? (
          <p className="mcp-muted">No Android ADB devices, AVDs, or iOS simulators detected on this host.</p>
        ) : (
          <div className="mcp-table">
            {sims.android.map((dev) => (
              <div key={dev.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{dev.name}</b><small>Android · {dev.id} · {dev.state}</small></span>
                <span />
                {dev.emulator && <button type="button" className="ghost" disabled={busy} onClick={() => stopSim("android", dev.id)}>Stop</button>}
              </div>
            ))}
            {sims.avds.map((avd) => (
              <div key={avd.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{avd.name}</b><small>Android AVD</small></span>
                <span />
                <button type="button" className="ghost" disabled={busy} onClick={() => bootSim("android", avd.id)}>Boot</button>
              </div>
            ))}
            {sims.ios.slice(0, 12).map((dev) => (
              <div key={dev.id} className="mcp-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
                <span className="mcp-name"><b>{dev.name}</b><small>iOS · {dev.runtime} · {dev.state}</small></span>
                <span />
                {dev.state === "Booted"
                  ? <button type="button" className="ghost" disabled={busy} onClick={() => stopSim("ios", dev.id)}>Stop</button>
                  : <button type="button" className="ghost" disabled={busy} onClick={() => bootSim("ios", dev.id)}>Boot</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
