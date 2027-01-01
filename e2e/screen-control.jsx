// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserAskCard } from "../apps/web/src/conversation/browser-ask-card.jsx";
import { ScreenControlBanner } from "../apps/web/src/screen-control/screen-control-banner.jsx";
import { ScreenPanel } from "../apps/web/src/screen-control/screen-panel.jsx";
import { ProjectModal } from "../apps/web/src/views/project-modal.jsx";
import { EditSessionModal } from "../apps/web/src/views/session-modals.jsx";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/projects-workspace.css";

// Bench: the agent settings with the switch, the Screen tab and the banner every view shows, against a mocked API.
// ?ask=1: the conversation shows the "Your turn on the screen" card; &pane=0: no Screen tab.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status, body });
  return body;
}

const params = new URLSearchParams(location.search);
const session = { id: "atlas-agent", name: "Atlas checkout", assistant: "claude", projectId: "shop", projectName: "Shop", canEdit: true, managed: true };

function Bench() {
  const [isEditing, setIsEditing] = useState(false);
  const [isProjectOpen, setIsProjectOpen] = useState(false);
  const [opened, setOpened] = useState("");
  const hasPane = params.get("pane") !== "0";
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100dvh" }}>
      <header style={{ flex: "none", height: 64, display: "flex", alignItems: "center", padding: "0 16px", borderBottom: "1px solid var(--ny-border)" }}>
        <button type="button" className="ny-btn" onClick={() => setIsEditing(true)}>Agent settings</button>
        <button type="button" className="ny-btn" onClick={() => setIsProjectOpen(true)}>Project settings</button>
        <span data-testid="opened" data-session={opened} />
      </header>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <main className="bench-main" style={{ flex: 1, minWidth: 0, padding: 16 }} />
        <aside style={{ width: "min(560px, 100vw)", display: "flex", flexDirection: "column", borderLeft: "1px solid var(--ny-border)" }}>
          {params.get("ask") && <div className="bench-card" style={{ marginTop: "auto", padding: "0 12px" }}><BrowserAskCard ask={{ id: "ask-1", reason: "Type the code you received by SMS", screen: true, chrome: true }} api={api} sessionId={session.id} /></div>}
          {hasPane && <ScreenPanel session={session} api={api} />}
        </aside>
      </div>
      <ScreenControlBanner api={api} isEnabled onOpen={setOpened} />
      {isProjectOpen && <ProjectModal project={{ id: "shop", name: "Shop", canEdit: true }} onClose={() => setIsProjectOpen(false)} onSaved={() => setIsProjectOpen(false)} />}
      {isEditing && <EditSessionModal session={session} projects={[{ id: "shop", name: "Shop" }]} onClose={() => setIsEditing(false)} onSaved={() => setIsEditing(false)} />}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Bench />);
