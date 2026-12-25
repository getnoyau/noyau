// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { AgentContextPreview } from "../apps/web/src/conversation/agent-context-preview.jsx";
import { EngineSwitchCard } from "../apps/web/src/conversation/engine-switch-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/design/touch.css";

const facts = "- [releases] Never release on a Friday: support is closed at the weekend.\n".repeat(12);
const launch = { moment: "launch", tokens: 1234, aroundTokens: 60, text: facts, parts: [{ title: "Project facts", text: facts, tokens: 640 }, { title: "Recent notes of other project agents, not verified", text: "A note.", tokens: 534 }] };
const sent = `You are Codex, taking over from a Claude agent in /repo.\n\n${"## Earlier messages\nAdd the export to the orders page.\n\n".repeat(30)}`;
const omitted = Array.from({ length: 20 }, (_, index) => ({ n: index + 1, direction: index % 2 ? "out" : "in", kind: null, from: null, at: null, text: `Message ${index + 1} about the first version of the page, with its long explanation. `.repeat(6) }));

async function api(url) {
  if (url.includes("/handovers/")) return { id: "abc123", prompt: sent, tokens: 5900, omitted };
  if (url.endsWith("moment=refresh")) throw new Error("The memory could not be read.");
  return url.endsWith("moment=handover") ? { moment: "handover", text: "", tokens: 0, parts: [], aroundTokens: 0 } : launch;
}
const event = { kind: "switch", from: "claude", to: "codex", carried: "history", contextTokens: 5_900, packet: { id: "abc123", included: 14, omitted: 96, shortened: 1 } };
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") === "light" ? "light" : "noyau";

createRoot(document.getElementById("root")).render(<main style={{ display: "grid", gap: 24, maxWidth: 820, margin: "0 auto", padding: 16, boxSizing: "border-box" }}>
  <AgentContextPreview session={{ id: "s1" }} api={api} />
  <EngineSwitchCard event={event} at="2026-12-25T10:00:00.000Z" chatId="switch" sessionId="s1" api={api} />
</main>);
