// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { EngineSwitchCard, QuotaSwitchProposal } from "../apps/web/src/conversation/engine-switch-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/agent-conversation.css";

// Every switch card the thread can show, plus the quota proposal with its buttons.
const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
if (params.get("persona")) localStorage.setItem("noyau:appearance", JSON.stringify({ persona: params.get("persona") }));
document.body.style.margin = "0";
window.calls = [];

const at = "2026-12-07T13:41:00.000Z";
const cards = {
  auto: { kind: "switch", reason: "quota", from: "codex", to: "claude", fromModel: "gpt-5.5", toModel: "claude-opus-5-5", carried: "history", contextTokens: 61_240 },
  manual: { kind: "switch", from: "claude", to: "antigravity", fromModel: "claude-opus-5-5", carried: "summary", contextTokens: 3_100 },
  blind: { kind: "switch", reason: "quota", from: "antigravity", to: "codex", carried: "none" },
  account: { kind: "account", engine: "claude", from: null, to: "work", toName: "Work Max", model: "claude-opus-5-5", reason: "quota" },
  legacy: { kind: "switch", from: "claude", to: "codex" },
};
const session = { id: "s-1", assistant: "claude", model: "claude-opus-5-5" };

function App() {
  return (
    <main style={{ display: "grid", gap: 4, padding: "16px 12px", background: "var(--ny-bg, var(--ny-surface))", minHeight: "100dvh", boxSizing: "border-box" }}>
      <QuotaSwitchProposal session={session} detail="Claude 5-hour limit reached. Resets at 17:45." alternatives={["antigravity", "codex"]} fallback={{ available: true }}
        accountSwitch={{ busy: false }} onMigrate={(id) => window.calls.push(["migrate", id])} onSwitchAccount={() => window.calls.push(["account"])}/>
      {Object.entries(cards).map(([name, event]) => <div key={name} data-case={name}><EngineSwitchCard event={event} at={at} chatId={name}/></div>)}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App/>);
