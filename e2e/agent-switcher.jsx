// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { TerminalAgentSwitcher } from "../apps/web/src/terminal-agent-switcher.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/views/terminal-view.css";
const since = new Date(Date.now() - 4 * 60_000).toISOString();
const sessions = [...[8, 2, 0, 1, 3, 4, 5, 6, 7, 9].map((i) => ({ id: `agent-${i}`, name: `Agent ${i}`, projectId: "one", agentStatus: i === 2 ? { state: "working", since } : i === 1 ? { state: "waiting" } : { state: "available" } })), { id: "other", name: "Autre projet", projectId: "two" }];
function Demo() { const [id, setId] = useState("agent-0"); const session = sessions.find((item) => item.id === id); return <><TerminalAgentSwitcher session={session} sessions={sessions} onOpen={setId} /><p>Ouvert : {session.name}</p></>; }
createRoot(document.getElementById("root")).render(<Demo />);
