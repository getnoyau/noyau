// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { EngineAccountsSettings, EngineAccountPicker } from "../apps/web/src/engine-accounts.jsx";
import { AccountsSection } from "../apps/web/src/account-group.jsx";
import { applyAppearance } from "../apps/web/src/appearance.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";

const google = [["free", "Gratuit"], ["google_ai_pro", "Google AI Pro"], ["google_ai_ultra", "Google AI Ultra"], ["code_assist_standard", "Workspace / Code Assist Standard"], ["enterprise", "Enterprise"]].map(([id, label]) => ({ id, label }));
const engines = [
  { id: "antigravity", label: "Antigravity", installed: true, quota: true, plans: google },
  { id: "gemini", label: "Gemini CLI", installed: true, quota: false, plans: google },
  { id: "opencode", label: "OpenCode", installed: false, quota: false, plans: [] },
];
const plan = (engine, id) => (id ? { id, label: engines.find((item) => item.id === engine).plans.find((item) => item.id === id).label, manual: true } : null);
const accounts = [
  { id: "antigravity-aaaaaaaaaaaaaaaaaaaaaaaa", engine: "antigravity", name: "Perso", connected: true, manualPlan: "google_ai_ultra", plan: plan("antigravity", "google_ai_ultra"), detectedPlan: null, quota: [{ label: "Gemini 3 Pro", remainingPercent: 64 }], login: null },
  { id: "antigravity-cccccccccccccccccccccccc", engine: "antigravity", name: "Ancien", connected: false, plan: null, detectedPlan: null, quota: null, login: null },
];
let current = null;
window.calls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  const method = options.method || "GET";
  window.calls.push([method, url, body]);
  const id = decodeURIComponent(url.split("/")[3] || "");
  const account = accounts.find((item) => item.id === id);
  if (url === "/api/engine-accounts" && method === "POST") {
    const created = { id: `${body.engine}-bbbbbbbbbbbbbbbbbbbbbbbb`, engine: body.engine, name: body.name, connected: false, plan: null, detectedPlan: null, quota: null, login: null };
    accounts.push(created); return { account: created };
  }
  if (url === "/api/engine-accounts") return { engines, guided: true, accounts: structuredClone(accounts) };
  if (url.endsWith("/login") && method === "POST") { account.login = { state: "waiting", startedAt: 1, url: "https://accounts.google.com/o/oauth2/auth?x=1", needsCode: true }; return { login: account.login }; }
  if (url.endsWith("/login") && method === "DELETE") { account.login = null; return { ok: true }; }
  if (url.endsWith("/login")) { const login = structuredClone(account.login); await window.heldPoll; return { login }; }
  if (account && method === "DELETE") { accounts.splice(accounts.indexOf(account), 1); return { ok: true }; }
  if (account && method === "PATCH") {
    if (body.name !== undefined) account.name = body.name;
    if (body.manualPlan !== undefined) { account.manualPlan = body.manualPlan || undefined; account.plan = plan(account.engine, body.manualPlan); }
    return { account };
  }
  if (url.endsWith("/engine-account") && method === "POST") { current = body.accountId; return { ok: true, resumed: true }; }
  if (url.endsWith("/engine-account")) return { engine: "antigravity", current, accounts: accounts.filter((item) => item.engine === "antigravity").map(({ id: key, name, connected }) => ({ id: key, name, connected })) };
  return {};
}
window.confirms = [];
window.confirm = (message) => { window.confirms.push(message); return true; };
const theme = new URLSearchParams(location.search).get("theme") || "noyau";
try { localStorage.setItem("noyau:theme", theme); } catch {}
applyAppearance(theme, {});
createRoot(document.getElementById("root")).render(<><div className="panel settings-list"><AccountsSection><EngineAccountsSettings api={api}/></AccountsSection></div><section className="engine-sheet" aria-label="Modèle"><EngineAccountPicker api={api} session={{ id: "noyau-1", assistant: "antigravity" }} working={false}/></section></>);
