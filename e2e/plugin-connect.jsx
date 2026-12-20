// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { PluginConnectCard, usePluginConnections } from "../apps/web/src/conversation/plugin-connect-card.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/design/touch.css";

// ?project: the key is for one project; ?locked: the vault is closed, its password is "right"; ?fails: the plugin refuses the value; ?long: long names.
const params = new URLSearchParams(location.search);
const isLong = params.has("long");
const isForProject = isLong || params.has("project");
let isLocked = params.has("locked");
let requests = [{
  id: "pcon-1", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 30 * 60_000, agent: { id: "s1", name: isLong ? "Agent for the spring campaign of every shop in the region" : "Publisher" },
  plugin: { id: "social", name: "Social" }, service: { id: "zernio", title: isLong ? "Zernio for teams, European region" : "Zernio" }, project: { id: "atlas", name: isLong ? "Atlas-international-marketing-and-partnerships" : "Atlas" },
  forProject: isForProject ? { id: "beacon", name: isLong ? "Beacon-regional-campaigns-and-events-team" : "Beacon" } : null, entry: isLong ? "zernio.production.europe-west.example.com" : "Zernio", secret: isLong ? "Publishing API key with read and write access" : "API key",
}];
window.apiCalls = [];
const fail = (message, status) => Object.assign(new Error(message), { status });
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  if (url === "/api/projects/atlas/vault/unlock") {
    if (body.password !== "right") throw fail("Wrong master password.", 403);
    isLocked = false;
    return { token: "vault-token" };
  }
  const decision = url.match(/^\/api\/plugin-connections\/([^/]+)\/(allow|refuse)$/);
  if (decision) {
    if (decision[2] === "allow" && isLocked) throw fail("The vault is locked. Unlock it to allow this.", 423);
    const next = { ...requests[0], isVaultLocked: false, ...(decision[2] === "refuse" ? { status: "denied" } : params.has("fails") ? { status: "failed", error: "Social did not accept this value. Check it in the vault, or connect Zernio in the plugin." } : { status: "done" }) };
    requests = [next];
    return { request: next };
  }
  return { requests: requests.map((request) => ({ ...request, isVaultLocked: request.status === "pending" && isLocked })) };
}
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";

function Harness() {
  const { pending, failed, decide, deciding, errors, close } = usePluginConnections(api, "s1");
  return <div className="agent-chat-feed" data-testid="feed" style={{ maxWidth: 760, margin: "0 auto", padding: 16, boxSizing: "border-box" }}>
    {[...pending, ...failed].map((request) => <PluginConnectCard key={request.id} request={request} isBusy={deciding === request.id} error={errors[request.id]} onDecide={decide} onClose={close} />)}
  </div>;
}

createRoot(document.getElementById("root")).render(<Harness />);
