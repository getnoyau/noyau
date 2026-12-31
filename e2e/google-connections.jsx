// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { GoogleConnectionsSettings } from "../apps/web/src/google-connections-settings.jsx";
import { GoogleApprovalCard, useGoogleApprovals } from "../apps/web/src/google-approvals.jsx";
import { GoogleClientPanel } from "../apps/web/src/admin/google-client-panel.jsx";
import { SettingsSection } from "../apps/web/src/shell/settings-sections.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/admin-center.css";
import "../apps/web/src/agent-conversation.css";

const params = new URLSearchParams(location.search);
const view = params.get("view") || "settings";
const GMAIL_READ = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL_COMPOSE = "https://www.googleapis.com/auth/gmail.compose";
const DRIVE_READ = "https://www.googleapis.com/auth/drive.readonly";
let config = params.get("unconfigured") ? { configured: false, clientId: "", hasClientSecret: false, clientType: "web", testing: true, redirectOrigin: "", webRedirectUri: "", linkedAccounts: 0 }
  : { configured: true, clientId: "1234-abcd.apps.googleusercontent.com", hasClientSecret: true, clientType: "web", testing: true, redirectOrigin: "https://noyau.example.ts.net", webRedirectUri: "https://noyau.example.ts.net/api/google/oauth/callback", linkedAccounts: 2 };
let codeProjects = [];
let linked = params.get("linked") !== "0";
let connectors = { gmail: { enabled: true, write: false }, calendar: { enabled: false, write: false }, drive: { enabled: true, write: false } };
const granted = () => ["openid", "email", GMAIL_READ, DRIVE_READ, ...(connectors.gmail.write ? [] : [])];
const status = () => {
  const missingScopes = linked && connectors.gmail.write && !granted().includes(GMAIL_COMPOSE) ? [GMAIL_COMPOSE] : [];
  return { configured: config.configured, clientType: config.clientType, testing: config.testing, account: linked ? { email: "alex.martin@example.com", connectedAt: Date.parse("2026-12-01T09:30:00Z"), scopes: granted(), needsReconnect: false } : null, connectors, codeProjects, codeChoices: [{ id: "atlas", name: "Atlas" }, { id: "nimbus", name: "Nimbus, the shop with a much longer project name than the others" }], lastUsed: linked ? { gmail: Date.parse("2026-12-07T08:12:00Z") } : {}, missingScopes };
};
let approvals = params.get("approvals") === "0" ? [] : [
  { id: "ap1", tool: "gmail_send", status: "pending", agent: { id: "s1", name: "Writer" }, createdAt: Date.now(), preview: { to: "lea@example.com", subject: "Quarterly report, final version with the corrected revenue table", body: `${"Hi Léa,\n\nHere is the final version of the report. The revenue table on page 4 is corrected.\n\nBest,\nAlex"}\n\n${"One more paragraph to read. ".repeat(20)}\n\nThe last paragraph.`, attachments: "report.pdf, annex.xlsx" } },
  { id: "ap2", tool: "calendar_create", status: "pending", agent: { id: "s1", name: "Writer" }, createdAt: Date.now(), preview: { summary: "Review with Léa", start: "2026-12-09T10:00", end: "2026-12-09T10:30", attendees: "lea@example.com", notify: true } },
];
window.apiCalls = [];
window.opened = [];
window.open = (url) => { window.opened.push(url); return {}; };
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  await new Promise((resolve) => setTimeout(resolve, Number(params.get("delay") || 0)));
  if (url === "/api/google/status") return status();
  if (url === "/api/google/code-projects") { if (body.projectIds.includes("nimbus")) throw new Error("The choice was not saved."); codeProjects = body.projectIds; return status(); }
  if (url === "/api/google/connectors") {
    for (const [id, patch] of Object.entries(body.connectors)) connectors[id] = { ...connectors[id], ...patch, write: Boolean((patch.enabled ?? connectors[id].enabled) && (patch.write ?? connectors[id].write)) };
    const next = status();
    return { ...next, consentNeeded: next.missingScopes.length > 0 };
  }
  if (url === "/api/google/connect") return { authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=s", mode: config.clientType === "desktop" ? "paste" : "redirect", redirectUri: config.webRedirectUri, scopes: [] };
  if (url === "/api/google/account" && method === "DELETE") { linked = false; return { revoked: true }; }
  if (url.startsWith("/api/google/approvals/")) {
    const [, id, decision] = url.match(/approvals\/([^/]+)\/(approve|deny)/);
    approvals = approvals.map((item) => (item.id === id ? { ...item, status: decision === "approve" ? "done" : "denied" } : item));
    return { approval: approvals.find((item) => item.id === id) };
  }
  if (url.startsWith("/api/google/approvals")) return { approvals };
  if (url === "/api/admin/google" && method === "PUT") {
    const { clientSecret, clearClientSecret, ...rest } = body;
    config = { ...config, ...rest, hasClientSecret: clearClientSecret ? false : config.hasClientSecret || Boolean(clientSecret) };
    config.configured = Boolean(config.clientId && config.hasClientSecret);
    config.webRedirectUri = `${config.redirectOrigin}/api/google/oauth/callback`;
    return config;
  }
  if (url === "/api/admin/google") return config;
  return {};
}

function ConversationCards() {
  const google = useGoogleApprovals(api, "s1");
  return <div className="agent-chat-feed google-e2e-conversation" style={{ maxWidth: 760, margin: "0 auto", padding: 16, display: "grid", gap: 12 }}>{google.pending.map((approval) => <GoogleApprovalCard key={approval.id} approval={approval} deciding={google.deciding} error={google.error} onDecide={google.decide} />)}</div>;
}

const PAGE = { padding: 24, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" };

function Harness() {
  if (view === "conversation") return <ConversationCards />;
  return (
    <div className="page settings-page" style={PAGE}>
      <div className="ny-settings-body">
        {view === "admin" ? (
          <SettingsSection id="google" bare title="Google" description="The Google Cloud OAuth client this instance uses.">
            <div className="nyadm"><GoogleClientPanel api={api} /></div>
          </SettingsSection>
        ) : (
          <SettingsSection id="connections" title="Connections" description="Your Google account for Gmail, Calendar and Drive, used by your agents.">
            <GoogleConnectionsSettings api={api} isAdmin onOpenAdmin={() => { window.openedAdmin = true; }} />
          </SettingsSection>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<Harness />);
