// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AccountsSection } from "../apps/web/src/account-group.jsx";
import { createRoot } from "react-dom/client";
import { ClaudeAccountsSettings } from "../apps/web/src/engine-controls.jsx";
import "../apps/web/src/styles.css";

const accounts = [{ id: "claude-aaaaaaaaaaaaaaaaaaaaaaaa", name: "Perso", connected: true, loginCommand: "CLAUDE_CONFIG_DIR=… claude" }];
window.calls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.calls.push([options.method || "GET", url, body]);
  if (options.method === "POST") {
    const account = { id: "claude-bbbbbbbbbbbbbbbbbbbbbbbb", name: body.name, connected: true, loginCommand: null, router: { preset: body.router.preset, label: "OpenRouter", baseUrl: "https://openrouter.ai/api", model: body.router.model || null } };
    accounts.push(account);
    return { account };
  }
  if (options.method === "PATCH") { accounts[1].router.model = body.router.model || null; return { account: accounts[1] }; }
  return { accounts: structuredClone(accounts) };
}
createRoot(document.getElementById("root")).render(<AccountsSection><ClaudeAccountsSettings api={api} /></AccountsSection>);
