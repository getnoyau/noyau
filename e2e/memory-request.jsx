// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRequestCard, useMemoryRequests } from "../apps/web/src/conversation/memory-request-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/design/touch.css";

// ?change: the fact is reworded instead of archived; ?long: long texts; ?stale: the request changed meanwhile.
const params = new URLSearchParams(location.search);
const isLong = params.has("long");
const text = isLong ? "Never deploy the site, the relay or the mobile applications without the written agreement of the founder, given in this conversation. ".repeat(3).trim() : "Never deploy without the founder's agreement.";
let requests = [{
  id: "f_1", key: "deploy.rule", kind: "decision", expiresAt: null, text,
  request: { action: params.has("change") || isLong ? "replace" : "archive", text: isLong ? text.replaceAll("Never", "Do not") : "Deploy the site freely, never the relay.", kind: "state", expiresAt: "2027-01-01T12:00:00.000Z", at: "2026-12-25T10:00:00.000Z", by: { name: isLong ? "Agent for the spring campaign of every shop in the region" : "Atlas", sessionId: "s1" } },
}];
window.apiCalls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  window.apiCalls.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
  if (method === "GET") return { requests };
  if (params.has("stale")) throw new Error("This request changed or was already answered.");
  requests = [];
  return { decided: "approved" };
}
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";

function Harness() {
  const { pending, decide, deciding, errors } = useMemoryRequests(api, "s1");
  return <div className="agent-chat-feed" style={{ maxWidth: 760, margin: "0 auto", padding: 16, boxSizing: "border-box" }}>
    {pending.map((item) => <MemoryRequestCard key={item.id} item={item} isBusy={deciding === item.id} error={errors[item.id]} onDecide={decide} />)}
  </div>;
}

createRoot(document.getElementById("root")).render(<Harness />);
