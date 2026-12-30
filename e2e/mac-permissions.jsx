// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MacPermissionsSettings } from "../apps/web/src/mac-permissions/mac-permissions-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/ui/modal.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/projects-workspace.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/design/touch.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/views/settings-view.css";

// Bench: the macOS permissions row and its dialog, against a mocked API.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status, body });
  return body;
}

createRoot(document.getElementById("root")).render(
  <div className="settings-page" style={{ padding: 16 }}>
    <div className="settings-list"><MacPermissionsSettings api={api} /></div>
  </div>,
);
