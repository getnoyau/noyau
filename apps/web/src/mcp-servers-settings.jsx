// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { api } from "./app/api.js";
import { tr } from "./i18n.js";
import "./mcp-servers-settings.css";

export function McpServersSettings() {
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", transport: "stdio", command: "", args: "", url: "", oauth: false, envNames: "", scope: "global" });

  const load = () => api("/api/mcp-servers")
    .then((res) => setServers(res?.servers || []))
    .catch((err) => setError(err.message))
    .finally(() => setLoading(false));

  useEffect(() => {
    load();
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.data?.type !== "noyau:mcp-oauth-done") return;
      if (event.data.ok) {
        setNotice("MCP OAuth connected.");
        setError("");
        load();
      } else {
        setError(event.data.message || "MCP OAuth failed.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function startOAuth(server) {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await api(`/api/mcp-servers/${encodeURIComponent(server.id)}/oauth/start`, { method: "POST", body: "{}" });
      if (res?.authorizeUrl) {
        const popup = window.open(res.authorizeUrl, "noyau-mcp-oauth", "width=560,height=720,noopener=no");
        if (!popup) window.location.assign(res.authorizeUrl);
      }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function disconnectOAuth(server) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/mcp-servers/${encodeURIComponent(server.id)}/oauth`, { method: "DELETE" });
      await load();
      setNotice(`Disconnected OAuth for ${server.name}.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function importAgents() {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await api("/api/mcp-servers/import", { method: "POST", body: "{}" });
      setServers(res?.servers || []);
      setNotice(res?.imported ? `Imported ${res.imported} MCP server${res.imported > 1 ? "s" : ""} from installed agents.` : "All detected MCP servers are already imported.");
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function addServer(event) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = {
        name: form.name,
        transport: form.transport,
        command: form.command,
        args: form.args.split(/\s+/).filter(Boolean),
        url: form.url,
        oauth: form.oauth,
        envNames: form.envNames.split(/[,\s]+/).filter(Boolean),
        scope: form.scope,
      };
      await api("/api/mcp-servers", { method: "POST", body: JSON.stringify(payload) });
      setForm({ name: "", transport: "stdio", command: "", args: "", url: "", oauth: false, envNames: "", scope: "global" });
      setAdding(false);
      await load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function toggleEnabled(server) {
    try {
      const res = await api(`/api/mcp-servers/${encodeURIComponent(server.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: !server.enabled }) });
      setServers((prev) => prev.map((s) => (s.id === server.id ? res.server : s)));
    } catch (err) { setError(err.message); }
  }

  async function changeScope(server, scope) {
    try {
      const res = await api(`/api/mcp-servers/${encodeURIComponent(server.id)}`, { method: "PATCH", body: JSON.stringify({ scope }) });
      setServers((prev) => prev.map((s) => (s.id === server.id ? res.server : s)));
    } catch (err) { setError(err.message); }
  }

  async function removeServer(server) {
    try {
      await api(`/api/mcp-servers/${encodeURIComponent(server.id)}`, { method: "DELETE" });
      setServers((prev) => prev.filter((s) => s.id !== server.id));
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="mcp-settings">
      <div className="mcp-settings-head">
        <div>
          <strong>MCP Servers</strong>
          <small>Manage stdio &amp; HTTP/OAuth MCP servers shared across projects and threads (env var names only, never secret values).</small>
        </div>
        <div className="mcp-settings-actions">
          <button type="button" className="ghost" disabled={busy} onClick={importAgents}>Import from agents</button>
          <button type="button" className="primary" onClick={() => setAdding((v) => !v)}>{adding ? tr("common.cancel") : "Add server"}</button>
        </div>
      </div>

      {error && <p className="mcp-error" role="alert">{error}</p>}
      {notice && <p className="mcp-notice" role="status">{notice}</p>}

      {adding && (
        <form className="mcp-form" onSubmit={addServer}>
          <div className="mcp-form-grid">
            <label>Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="github" /></label>
            <label>Transport
              <select value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value })}>
                <option value="stdio">stdio (local command)</option>
                <option value="http">HTTP / SSE</option>
              </select>
            </label>
            <label>Scope
              <select value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="global">Global (all threads)</option>
                <option value="projects">Per project</option>
                <option value="threads">Per thread</option>
              </select>
            </label>
          </div>
          {form.transport === "stdio" ? (
            <div className="mcp-form-grid">
              <label>Command<input required value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="npx" /></label>
              <label>Args<input value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} placeholder="-y @modelcontextprotocol/server-github" /></label>
            </div>
          ) : (
            <div className="mcp-form-grid">
              <label>Endpoint URL<input required type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://mcp.example.com/sse" /></label>
              <label className="mcp-check"><input type="checkbox" checked={form.oauth} onChange={(e) => setForm({ ...form, oauth: e.target.checked })} /><span>OAuth gateway sign-in</span></label>
            </div>
          )}
          <label>Environment variable names (comma-separated, values stay in host env)
            <input value={form.envNames} onChange={(e) => setForm({ ...form, envNames: e.target.value })} placeholder="GITHUB_TOKEN, LINEAR_API_KEY" />
          </label>
          <div className="mcp-form-foot"><button type="submit" className="primary" disabled={busy}>{tr("common.save")}</button></div>
        </form>
      )}

      {loading ? <p className="mcp-muted">{tr("common.loading")}</p> : !servers.length ? (
        <p className="mcp-muted">No MCP servers configured yet. Click “Import from agents” to scan Claude, Codex, and Cursor.</p>
      ) : (
        <div className="mcp-table" role="table" aria-label="MCP servers">
          <div className="mcp-row mcp-row-head" role="row">
            <span>Server</span><span>Target</span><span>Scope</span><span>Status</span><span />
          </div>
          {servers.map((server) => (
            <div key={server.id} className={`mcp-row${server.enabled ? "" : " is-off"}`} role="row">
              <span className="mcp-name">
                <b>{server.name}</b>
                <small>{server.transport.toUpperCase()}{server.oauth ? " · OAuth" : ""}{server.source && server.source !== "manual" ? ` · ${server.source}` : ""}</small>
              </span>
              <span className="mcp-target" title={server.transport === "http" ? server.url : `${server.command} ${(server.args || []).join(" ")}`}>
                {server.transport === "http" ? server.url : `${server.command} ${(server.args || []).join(" ")}`.trim()}
                {server.envNames?.length > 0 && <small>env: {server.envNames.join(", ")}</small>}
                {server.transport === "http" && (
                  <span className="mcp-oauth-row">
                    {server.oauthConnected ? (
                      <>
                        <span className="mcp-oauth-badge">OAuth connected</span>
                        <button type="button" className="mcp-oauth-btn" disabled={busy} onClick={() => disconnectOAuth(server)}>Disconnect</button>
                      </>
                    ) : server.oauth ? (
                      <button type="button" className="mcp-oauth-btn" disabled={busy} onClick={() => startOAuth(server)}>Connect OAuth</button>
                    ) : null}
                  </span>
                )}
              </span>
              <span>
                <select className="mcp-scope" value={server.scope || "global"} onChange={(e) => changeScope(server, e.target.value)}>
                  <option value="global">Global</option>
                  <option value="projects">Projects</option>
                  <option value="threads">Threads</option>
                </select>
              </span>
              <span>
                <button type="button" role="switch" aria-checked={server.enabled} className={`ny-switch${server.enabled ? " on" : ""}`} onClick={() => toggleEnabled(server)}><span aria-hidden="true" /></button>
              </span>
              <span>
                <button type="button" className="mcp-del" aria-label={`Remove ${server.name}`} onClick={() => removeServer(server)}>×</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
