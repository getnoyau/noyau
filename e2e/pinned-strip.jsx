// SPDX-License-Identifier: AGPL-3.0-only
// Bench for the pinned bar beside the agent switcher: the conversation broadcasts pins, the bar shows them.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/views/terminal-view.css";
import { TerminalAgentSwitcher } from "../apps/web/src/terminal-agent-switcher.jsx";
import { PinnedStrip } from "../apps/web/src/conversation/pinned-strip.jsx";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";
const sessions = Array.from({ length: 6 }, (_, i) => ({ id: `agent-${i}`, name: `Agent number ${i}`, projectId: "one" }));
const session = { ...sessions[0], pinnedMessages: [] };
window.jumps = [];
window.removals = [];
window.addEventListener("noyau:jump-pin", (event) => window.jumps.push(event.detail.pinId));
window.addEventListener("noyau:remove-pin", (event) => window.removals.push(event.detail.pinId));
window.publishPins = (count) => window.dispatchEvent(new CustomEvent("noyau:pins-changed", { detail: { sessionId: session.id, pinnedMessages: Array.from({ length: count }, (_, i) => ({ id: `pin-${i}`, direction: i % 2 ? "out" : "in", preview: `Pinned message number ${i} with a fairly long preview text` })) } }));

function Bench() {
  const [revealed, setRevealed] = useState(0);
  return <div className="terminal-page">
    <TerminalAgentSwitcher session={session} sessions={sessions} onOpen={() => {}} rightSlot={<PinnedStrip session={session} onReveal={() => setRevealed((n) => n + 1)} />} />
    <p data-testid="revealed">{revealed}</p>
  </div>;
}
createRoot(document.getElementById("root")).render(<Bench />);
