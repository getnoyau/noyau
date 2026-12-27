// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ChromeExtensionSettings from "../apps/web/src/chrome-extension-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.theme = theme;
let tokens = [{ id: "a1b2c3d4e5f60718", name: "Chrome · Work laptop with a rather long profile name", scope: "extension", createdAt: Date.parse("2026-11-02"), expiresAt: Date.parse("2027-11-02"), expired: false, lastUsedAt: Date.parse("2026-12-06") }];
// ?requests=1: a browser asked for access from the extension.
let requests = new URLSearchParams(location.search).get("requests") ? [{ id: "req1", code: "K7Q-2MX", name: "Chrome on Linux", createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000 }] : [];
window.apiCalls = [];
let chromeInstalled = false;
let chromePending = false;
let codexReady = false;
let askFirst = false;
// ?accounts=year: every Claude account is connected for a year.
const isYearOnly = new URLSearchParams(location.search).get("accounts") === "year";
let claudeAccounts = [
  { id: "year", name: "first.person.with.a.long.address@company.example.com", chrome: "longSignIn" },
  ...(isYearOnly ? [] : [{ id: "usual", name: "second@example.com", chrome: "ready" }, { id: "router", name: "Work gateway", chrome: "provider" }, { id: "out", name: "Old account", chrome: "signedOut" }]),
];
let sites = [{ site: "https://x.com", allowedAtMs: Date.parse("2026-12-10") }, { site: "https://accounts.example-long-subdomain.co.uk", allowedAtMs: Date.parse("2026-12-09") }];
async function api(url, options = {}) {
  const method = options.method || "GET";
  window.apiCalls.push({ url, method, body: options.body });
  // ?chrome=0: nothing paired, Codex without a browser tool; the one-click setup fixes it.
  if (url === "/api/chrome-agents") {
    const paired = new URLSearchParams(location.search).get("chrome") !== "0" && tokens.length > 0;
    const local = [
      { id: "chrome", name: "Google Chrome", profiles: [{ dir: "Profile 1", name: "work" }, { dir: "Default", name: "Personal" }], installed: chromeInstalled, pending: chromePending, manual: true, ...(chromePending ? { folder: "/opt/noyau/chrome-extension/chrome" } : {}), version: chromeInstalled || chromePending ? "0.4.0" : null, latest: "0.4.0", profile: chromeInstalled ? "Profile 1" : null, connected: chromeInstalled, paired: chromeInstalled || chromePending },
      { id: "brave", name: "Brave", profiles: [{ dir: "Default", name: "Default" }], installed: false, pending: false, manual: false, version: null, latest: "0.4.0", profile: null, connected: false, paired: false },
    ];
    return { local, chrome: { paired, online: paired, browsers: paired ? tokens.map(({ id, name }) => ({ id, name })) : [], sites, askFirst }, engines: [{ id: "claude", ready: claudeAccounts.some((account) => account.chrome === "ready"), via: "Claude in Chrome", action: null, accounts: claudeAccounts }, { id: "codex", ready: codexReady, via: codexReady ? "chrome-devtools" : "Chrome DevTools MCP", action: codexReady ? null : { kind: "configure" } }, { id: "antigravity", ready: true, via: "Antigravity browser", action: null }] };
  }
  if (url === "/api/chrome-agents/browsers/chrome/install") { chromePending = true; setTimeout(() => { chromePending = false; chromeInstalled = true; }, 6000); return { installed: false, pending: true, manual: true }; }
  if (url === "/api/chrome-agents/browsers/chrome") { chromeInstalled = false; chromePending = false; return { removed: true }; }
  if (url === "/api/chrome-agents/sites" && method === "DELETE") { const { site } = JSON.parse(options.body); sites = sites.filter((entry) => entry.site !== site); return { site, removed: true }; }
  if (url === "/api/chrome-agents/ask-first" && method === "PUT") { askFirst = JSON.parse(options.body).askFirst === true; return { askFirst }; }
  if (url === "/api/setup/accounts/claude/year/login") {
    if (method === "DELETE") return {};
    if (method === "POST") claudeAccounts = claudeAccounts.map((account) => (account.id === "year" ? { ...account, chrome: "ready" } : account));
    return { login: { state: "connected" } };
  }
  if (url === "/api/chrome-agents/codex") { codexReady = true; return { added: true }; }
  if (url === "/api/extension/pairing-codes" && method === "POST") return { code: "K7Q2M-XH9PA", expiresAt: Date.now() + 10 * 60_000 };
  if (url === "/api/extension/pairing-codes") return {};
  if (url === "/api/extension/pair-requests") return { requests: new URLSearchParams(location.search).get("member") === "1" ? requests.map(({ code, ...entry }) => entry) : requests };
  if (url.startsWith("/api/extension/pair-requests/")) {
    if (method === "POST") tokens = [...tokens, { id: "f0e1d2c3b4a59687", name: "Chrome · Chrome on Linux", scope: "extension", createdAt: Date.now(), expiresAt: Date.now() + 365 * 86_400_000, expired: false, lastUsedAt: null }];
    requests = [];
    return null;
  }
  if (method === "DELETE") { tokens = tokens.filter((token) => !url.endsWith(token.id)); return {}; }
  return { tokens };
}
createRoot(document.getElementById("root")).render(<ChromeExtensionSettings api={api}/>);
