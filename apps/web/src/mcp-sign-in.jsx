// SPDX-License-Identifier: AGPL-3.0-only
// MCP server OAuth sign-in requested by the agent: paste the browser's final http://localhost:... redirect URL.
import React, { useState } from "react";
import { tr } from "./i18n.js";

export function McpSignInCard({ api, sessionId }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function finish(event) {
    event.preventDefault();
    setBusy(true); setNote("");
    try { await api(`/api/sessions/${encodeURIComponent(sessionId)}/mcp-oauth`, { method: "POST", body: JSON.stringify({ url }) }); setUrl(""); setNote(tr("mcp.signPassedAgent")); }
    catch (error) { setNote(error.message); } finally { setBusy(false); }
  }
  return <section className="pane-prompt mcp-sign-in" aria-label={tr("mcp.mcpServerSign")}>
    <header className="pane-prompt-head">
      <span className="pane-prompt-kind">{tr("mcp.mcpServerSign")}</span>
    </header>
    <p className="pane-prompt-hint">{tr("mcp.openLinkAgentShowsApprove")}</p>
    <form className="pane-prompt-free" onSubmit={finish}>
      <input aria-label={tr("mcp.callbackAddress")} placeholder="http://localhost:…/callback?code=…" value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="off" spellCheck={false}/>
      <button type="submit" disabled={busy || !url.trim()}>{tr("mcp.finishSign")}</button>
    </form>
    {note && <small className="pane-prompt-hint" role="status">{note}</small>}
  </section>;
}
