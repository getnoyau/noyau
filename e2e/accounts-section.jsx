// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { AccountsSection } from "../apps/web/src/account-group.jsx";
import { ClaudeAccountsSettings } from "../apps/web/src/engine-controls.jsx";
import { CodexAccountsSettings } from "../apps/web/src/codex-accounts.jsx";
import { EngineAccountsSettings } from "../apps/web/src/engine-accounts.jsx";
import { EngineProvidersSettings } from "../apps/web/src/engine-providers.jsx";
import { applyAppearance } from "../apps/web/src/appearance.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";

const plans = [["free", "Gratuit"], ["google_ai_pro", "Google AI Pro"]].map(([id, label]) => ({ id, label }));
const engines = [
  { id: "antigravity", label: "Antigravity", installed: true, quota: true, plans },
  { id: "gemini", label: "Gemini CLI", installed: true, quota: false, plans },
  { id: "opencode", label: "OpenCode", installed: false, quota: false, plans: [] },
];
const registry = ["opencode", "cursor", "grok", "kiro", "copilot", "pi", "freehand"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), installed: false, installable: true, installLabel: "npm", auth: { state: "unknown" } }));
registry.push({ id: "gemini", label: "Gemini CLI", installed: true, version: "0.40", auth: { state: "connected" }, loginCommand: "gemini" });
const accounts = [{ id: "antigravity-aaaaaaaaaaaaaaaaaaaaaaaa", engine: "antigravity", name: "Perso", connected: true, plan: null, detectedPlan: null, quota: null, login: null }];
let claude = [{ id: "c1", name: "Claude travail", connected: true }];
let codex = [{ id: "codex-1", name: "Codex perso", connected: true }];
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  if (url === "/api/engine-registry") return { engines: registry, canInstall: true };
  if (url === "/api/engine-accounts" && method === "POST") { const created = { id: `${body.engine}-${String(accounts.length).repeat(24).slice(0, 24)}`, engine: body.engine, name: body.name, connected: false, plan: null, detectedPlan: null, quota: null, login: null }; accounts.push(created); return { account: created }; }
  if (url === "/api/engine-accounts") return { engines, guided: true, accounts: structuredClone(accounts) };
  if (url.startsWith("/api/engine-accounts/") && url.endsWith("/login")) return { login: null };
  if (url.startsWith("/api/engine-accounts/") && method === "DELETE") { accounts.splice(accounts.findIndex((item) => item.id === decodeURIComponent(url.split("/")[3])), 1); return { ok: true }; }
  if (url === "/api/claude-accounts") return { accounts: claude };
  if (url === "/api/codex-accounts") return { accounts: codex };
  return {};
}
window.confirms = [];
window.confirm = (message) => { window.confirms.push(message); return true; };
const theme = new URLSearchParams(location.search).get("theme") || "noyau";
try { localStorage.setItem("noyau:theme", theme); } catch {}
applyAppearance(theme, {});
createRoot(document.getElementById("root")).render(<div className="panel settings-list">
  <AccountsSection><strong>Accounts</strong><ClaudeAccountsSettings api={api}/><CodexAccountsSettings api={api}/><EngineAccountsSettings api={api}/></AccountsSection>
  <EngineProvidersSettings api={api}/>
</div>);
