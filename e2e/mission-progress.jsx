// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MissionBoard } from "../apps/web/src/missions/mission-board.jsx";
import { QuotaForecast } from "../apps/web/src/quota-forecast.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";

const board = {
  id: "csv", title: "Mission · CSV export", objective: "Let customers export their orders.", agentId: "noyau-agent-a1", agentName: "Builder", updatedAt: new Date().toISOString(),
  features: [
    { id: "a1b2c3", title: "Export button on the orders page", status: "done", proof: { test: "e2e/orders-export.spec.mjs", commit: "4f9c2a1e7b", capture: "https://example.com/export.png" }, note: "" },
    { id: "d4e5f6", title: "Streaming for exports over 10 000 rows, so a long period does not time out", status: "inProgress", proof: {}, note: "Half of the rows stream" },
    { id: "a7b8c9", title: "Dates in ISO format", status: "blocked", proof: { test: "test/dates.test.js" }, note: "Waiting for the locale decision" },
    { id: "b3c4d5", title: "Totals row", status: "review", proof: { commit: "9e8d7c6b5a" }, note: "" },
    { id: "f0e1d2", title: "Column picker", status: "planned", proof: {}, note: "" },
  ],
};
async function api(url) {
  const agents = Number(new URL(url, location.origin).searchParams.get("agents"));
  return { agents, available: true, providers: [{ provider: "claude", basis: 12, perAgent: { low: 3, typical: 5, high: 8 }, total: { low: 3 * agents, typical: 5 * agents, high: 8 * agents } }] };
}
function Page() {
  const [isOpen, setIsOpen] = React.useState(false);
  return (
    <div style={{ display: "grid", gap: 12, padding: 16 }}>
      <QuotaForecast api={api} agents={3} />
      <button type="button" onClick={() => setIsOpen(true)}>Open board</button>
      {isOpen && <MissionBoard board={board} onClose={() => setIsOpen(false)} />}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Page />);
