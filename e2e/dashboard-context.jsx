// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { DashboardAgentCard } from "../apps/web/src/app/dashboard-cards.jsx";

const session = {
  id: "fixture",
  name: "Atlas",
  assistant: "claude",
  contextAdvice: { percent: 40, level: "normal" },
};

createRoot(document.getElementById("root")).render(<DashboardAgentCard session={session} onOpen={() => {}} />);
