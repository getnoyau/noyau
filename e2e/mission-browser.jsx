// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MissionBrowserPanel } from "../apps/web/src/mission-browser/mission-browser-panel.jsx";
import { BrowserAskCard } from "../apps/web/src/conversation/browser-ask-card.jsx";
import "../apps/web/src/agent-conversation.css";

// Bench: the panel as a tab of the conversation's right panel (inline, user-resizable width).
// ?ask=<reason>: the conversation shows the "Your turn in the browser" card above it.
// &botcheck=<url>: that page is a bot check; &chrome=1: Noyau for Chrome listens; &inchrome=1: a hand-over runs; &pane=0: the card alone, as on a phone.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status });
  return body;
}

function Bench() {
  const [inserted, setInserted] = useState("");
  const [closedTimeline, setClosedTimeline] = useState(0);
  useEffect(() => {
    const close = () => setClosedTimeline((count) => count + 1);
    window.addEventListener("noyau:close-timeline", close);
    return () => window.removeEventListener("noyau:close-timeline", close);
  }, []);
  const params = new URLSearchParams(location.search);
  const askReason = params.get("ask");
  const botCheckUrl = params.get("botcheck");
  const ask = { id: "ask-1", reason: askReason, ...(botCheckUrl ? { botCheck: "cloudflare", url: botCheckUrl } : {}), chrome: params.get("chrome") === "1", inChrome: params.get("inchrome") === "1" };
  return (
    <div style={{ display: "flex", height: "100dvh" }}>
      <main className="bench-main" style={{ flex: 1, minWidth: 0, padding: 16 }}><pre data-testid="composer" style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{inserted}</pre><span data-testid="timeline-closed" data-count={closedTimeline} /></main>
      <aside className="mission-browser-bench" style={{ width: "min(560px, 100vw)", display: "flex", flexDirection: "column", borderLeft: "1px solid var(--ny-border)" }}>
        {askReason && <div className="bench-card" style={{ padding: "0 12px" }}><BrowserAskCard ask={ask} api={api} sessionId="atlas-agent" /></div>}
        {params.get("pane") !== "0" && <MissionBrowserPanel session={{ id: "atlas-agent", projectId: "shop", projectName: "Shop" }} api={api} onInsert={setInserted} localPreview={() => <p data-testid="local-preview">Local preview</p>} />}
      </aside>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Bench />);
