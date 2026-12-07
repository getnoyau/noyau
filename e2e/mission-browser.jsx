// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MissionBrowserPanel } from "../apps/web/src/mission-browser/mission-browser-panel.jsx";

// Bench: the panel as a tab of the conversation's right panel (inline, user-resizable width).
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status });
  return body;
}

function Bench() {
  const [inserted, setInserted] = useState("");
  return (
    <div style={{ display: "flex", height: "100dvh" }}>
      <main className="bench-main" style={{ flex: 1, minWidth: 0, padding: 16 }}><pre data-testid="composer" style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{inserted}</pre></main>
      <aside className="mission-browser-bench" style={{ width: "min(560px, 100vw)", display: "flex", flexDirection: "column", borderLeft: "1px solid var(--ny-border)" }}>
        <MissionBrowserPanel session={{ id: "atlas-agent", projectId: "shop" }} api={api} onInsert={setInserted} localPreview={() => <p data-testid="local-preview">Local preview</p>} />
      </aside>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Bench />);
