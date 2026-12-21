// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { CaptchaCard } from "../apps/web/src/screen-control/captcha-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/ui/modal.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/design/touch.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";

// Bench: the captcha card against a mocked screen API.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status });
  return body;
}

const ask = { id: "ask-1", reason: "Captcha to solve on shop.example", screen: true, captcha: "recaptcha", region: { x: 760, y: 360, width: 420, height: 380 } };
createRoot(document.getElementById("root")).render(
  <div style={{ padding: 16, maxWidth: 720 }}><CaptchaCard ask={ask} api={api} sessionId="atlas" /></div>,
);
