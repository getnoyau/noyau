// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { ClaudeAccountsSettings } from "../apps/web/src/engine-controls.jsx";
import "../apps/web/src/agent-conversation.css";
import { mockLogin } from "./helpers/mock-login.js";

let accounts = location.search.includes("duplicate") ? [{ id: "existing", name: "Compte existant", connected: true, duplicateOf: "other", loginCommand: "claude auth login --claudeai" }] : [];
window.finishTestReconnection = () => { accounts = accounts.map((account) => ({ ...account, duplicateOf: null })); };
async function api(url, options) {
  const login = mockLogin(url, options, (_engine, id) => { accounts = accounts.map((account) => account.id === id ? { ...account, connected: true, duplicateOf: null } : account); });
  if (login) return login;
  if (options?.method === "POST") { const account = { id: "example", name: JSON.parse(options.body).name, connected: false }; accounts.push(account); return { account, accounts }; }
  return { accounts };
}
createRoot(document.getElementById("root")).render(<ClaudeAccountsSettings api={api}/>);
