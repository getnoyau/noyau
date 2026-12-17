// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ProjectTracking from "../apps/web/src/project-tracking.jsx";
import { QuotaForecast } from "../apps/web/src/quota-forecast.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";

const spec = "# Goal\nCustomers export their orders as CSV.\n\n## Scope\n- Orders page only\n\n## Acceptance criteria\n- Exports every order of the period\n- Opens in a spreadsheet without an import step";
const board = {
  id: "csv", title: "Mission · CSV export", objective: "Let customers export their orders.", agentId: "noyau-agent-a1", agentName: "Builder", updatedAt: new Date().toISOString(), kpis: [], items: [], reports: [],
  spec: { status: "pending", version: 2, text: spec, submittedAt: new Date().toISOString(), note: "" },
  features: [
    { id: "a1b2c3", title: "Export button on the orders page", status: "done", proof: { test: "e2e/orders-export.spec.mjs", commit: "4f9c2a1e7b", capture: "https://example.com/export.png" }, note: "" },
    { id: "d4e5f6", title: "Streaming for exports over 10 000 rows, so a long period does not time out", status: "inProgress", proof: {}, note: "Half of the rows stream" },
    { id: "a7b8c9", title: "Dates in ISO format", status: "blocked", proof: { test: "test/dates.test.js" }, note: "Waiting for the locale decision" },
    { id: "f0e1d2", title: "Column picker", status: "planned", proof: {}, note: "" },
  ],
};
window.apiCalls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  if (url.startsWith("/api/quota-forecast")) {
    const agents = Number(new URL(url, location.origin).searchParams.get("agents"));
    return { agents, available: true, providers: [{ provider: "claude", basis: 12, perAgent: { low: 3, typical: 5, high: 8 }, total: { low: 3 * agents, typical: 5 * agents, high: 8 * agents } }] };
  }
  if (url.endsWith("/spec/decision")) {
    if (body.decision === "approve") board.spec = { ...board.spec, text: body.text || board.spec.text, status: "started", edited: Boolean(body.text) };
    else board.spec = { ...board.spec, status: "rejected", note: body.note };
    return { spec: board.spec, started: body.decision === "approve", notified: body.decision === "reject" };
  }
  if (url === "/api/projects/p1/tracking") {
    const done = board.features.filter((feature) => feature.status === "done").length;
    return {
      boards: [{ id: board.id, title: board.title, agentId: board.agentId, agentName: board.agentName, updatedAt: board.updatedAt, counts: { planned: 0, inProgress: 0, waiting: 0, done: 0 }, progress: { done, total: board.features.length }, spec: { status: board.spec.status, version: board.spec.version } }],
      waiting: [],
      specs: board.spec.status === "pending" ? [{ boardId: board.id, boardTitle: board.title, agentName: board.agentName, version: board.spec.version }] : [],
    };
  }
  if (url === "/api/projects/p1/tracking/csv") return board;
  throw new Error(`Unexpected ${url}`);
}
localStorage.setItem("e2e:tracking", "1");
createRoot(document.getElementById("root")).render(
  <div style={{ display: "grid", gap: 12, padding: 16 }}>
    <QuotaForecast api={api} agents={3} />
    <ProjectTracking project={{ id: "p1", name: "Shop" }} api={api} storageKey="e2e:tracking" />
  </div>,
);
