// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { ComputerControlSettings } from "../apps/web/src/screen-control/computer-control-settings.jsx";
import { ScreenControlBanner } from "../apps/web/src/screen-control/screen-control-banner.jsx";
import { ScreenPillSlot } from "../apps/web/src/screen-control/pill-slot.jsx";
import { ComputerSetupCard } from "../apps/web/src/screen-control/setup-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/ui/modal.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/projects-workspace.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/design/touch.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/views/settings-view.css";

// Bench: the global Computer control row and the "An agent wants to control this computer" card, against a mocked API.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status, body });
  return body;
}

// ?slot=1: the row the phone headers keep for the pill.
const hasSlot = new URLSearchParams(location.search).get("slot") === "1";

createRoot(document.getElementById("root")).render(
  <div className="settings-page" style={{ padding: 16 }}>
    {hasSlot && <ScreenPillSlot />}
    <div className="settings-list"><ComputerControlSettings api={api} /></div>
    <ComputerSetupCard name="Atlas checkout" />
    <ScreenControlBanner api={api} isEnabled onOpen={() => {}} />
  </div>,
);
