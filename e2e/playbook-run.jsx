// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import PlaybooksView from "../apps/web/src/playbooks-view.jsx";

// Bench: a playbook run opened as an ask's notification does (?run=<id>&browser=1), against a mocked API.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status });
  return body;
}

const params = new URLSearchParams(location.search);
const focus = { runId: params.get("run"), projectId: "shop", browser: params.get("browser") === "1" };
createRoot(document.getElementById("root")).render(
  <div className="pb-bench" style={{ padding: 16, minHeight: "100dvh", boxSizing: "border-box" }}>
    <PlaybooksView api={api} projects={[{ id: "shop", name: "Shop" }]} focus={focus} />
  </div>,
);
