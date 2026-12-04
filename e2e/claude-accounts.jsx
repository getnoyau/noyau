// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { ClaudeAccountsSettings } from "../apps/web/src/engine-controls.jsx";
import "../apps/web/src/agent-conversation.css";

let accounts = location.search.includes("duplicate") ? [{ id: "existing", name: "Compte existant", connected: true, duplicateOf: "other", loginCommand: "claude auth login --claudeai" }] : [];
window.finishTestReconnection = () => { accounts = accounts.map((account) => ({ ...account, duplicateOf: null })); };
async function api(_url, options) {
  if (options?.method === "POST") accounts.push({ id: "example", name: JSON.parse(options.body).name, connected: false, loginCommand: "claude auth login --claudeai" });
  return { accounts };
}
createRoot(document.getElementById("root")).render(<ClaudeAccountsSettings api={api}/>);
