// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AccountsSection } from "../apps/web/src/account-group.jsx";
import { createRoot } from "react-dom/client";
import { CodexAccountsSettings, CodexAccountPicker } from "../apps/web/src/codex-accounts.jsx";
import "../apps/web/src/styles.css";
import { mockLogin } from "./helpers/mock-login.js";

const accounts = [{ id: "codex-aaaaaaaaaaaaaaaaaaaaaaaa", name: "Perso", connected: true, method: "ChatGPT", loginCommand: "CODEX_HOME='/x/a' codex login --device-auth", quota: [{ label: "5 h", remainingPercent: 72, resetsAt: null }] }, { id: "codex-cccccccccccccccccccccccc", name: "Ancien", connected: false, loginCommand: "x", quota: null }];
let current = null;
window.calls = [];
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } });
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.calls.push([options.method || "GET", url, body]);
  const login = mockLogin(url, options, (_engine, id) => { for (const account of accounts) if (account.id === id) account.connected = true; });
  if (login) return login;
  if (url === "/api/codex-accounts" && options.method === "POST") {
    const account = { id: "codex-bbbbbbbbbbbbbbbbbbbbbbbb", name: body.name, connected: false, loginCommand: "CODEX_HOME='/x/b' codex login --device-auth", quota: null };
    accounts.push(account); return { account };
  }
  if (url === "/api/codex-accounts") return { accounts: structuredClone(accounts) };
  if (url.endsWith("/codex-account") && options.method === "POST") { current = body.accountId; return { ok: true, resumed: true }; }
  if (url.endsWith("/codex-account")) return { current, accounts: accounts.map(({ id, name, connected }) => ({ id, name, connected })) };
  return {};
}
window.confirm = () => true;
createRoot(document.getElementById("root")).render(<><AccountsSection><CodexAccountsSettings api={api}/></AccountsSection><section className="engine-sheet" aria-label="Modèle"><CodexAccountPicker api={api} session={{ id: "noyau-1", assistant: "codex" }} working={false}/></section></>);
