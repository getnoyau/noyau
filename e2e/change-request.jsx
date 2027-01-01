// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { ChangeRequestCard } from "../apps/web/src/conversation/change-request-card.jsx";
import { useAgentRequests } from "../apps/web/src/conversation/use-agent-requests.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/agent-conversation.css";
import "../apps/web/src/design/touch.css";

// ?moved: the setting changes before the first tap; ?full: several networks, subjects, no recent message, long names.
const params = new URLSearchParams(location.search);
const isFull = params.has("full");
const off = { account: "", isOn: false, mode: "copy", dailyMax: 2, ownAnswersOn: false, ownMode: "copy", ownDailyMax: 20 };
const youtube = (before) => ({ network: "youtube", before, after: { ...before, account: "acme", isOn: true, mode: "browserAuto", dailyMax: 3 }, asksOthers: true, asksOwn: false, isNewAccount: !before.account, isAccountVerified: !isFull, needsApi: false });
const more = [
  { network: "instagram", before: { ...off, account: "acme.studio" }, after: { ...off, account: "acme.studio", ownAnswersOn: true, ownMode: "auto", ownDailyMax: 60 }, asksOthers: false, asksOwn: true, isNewAccount: false, isAccountVerified: true, needsApi: true },
  { network: "x", before: { ...off, account: "acme", isOn: true, mode: "browser" }, after: { ...off, account: "acme", mode: "browser" }, asksOthers: false, asksOwn: false, isNewAccount: false, isAccountVerified: true, needsApi: false },
];
let request = {
  id: "chg-1", status: "pending", kind: "comments", digest: "first", createdAt: Date.now(), isOutdated: false, isUnprompted: isFull,
  agent: { id: "s1", name: isFull ? "Agent for the spring campaign of every shop in the region" : "Publisher" }, project: { id: "atlas", name: isFull ? "Atlas-international-marketing-and-partnerships" : "Atlas" },
  effect: { runStatus: isFull ? "none" : "active", networks: [youtube(off), ...(isFull ? more : [])], topics: isFull ? { before: ["tmux"], after: ["tmux", "running several coding agents", "worktrees"] } : null },
};
// ?playbook: starts one that publishes alone; ?opens: one that the tap only prepares.
const pair = (en, fr) => ({ en, fr });
if (params.has("playbook") || params.has("opens")) {
  const opens = params.has("opens");
  request = { ...request, kind: "playbook", effect: {
    playbook: opens ? "connect-social" : "useful-comments", opens, missing: opens ? ["Zernio"] : [], title: opens ? pair("Connect your social accounts", "Relier les réseaux sociaux") : pair("Useful comments, every day", "Commentaires utiles, chaque jour"),
    choices: opens ? [{ question: pair("Which networks do you want to connect?", "Quels réseaux veux-tu relier ?"), answers: ["Zernio", "YouTube"] }] : [],
    agents: [{ title: pair("Comments", "Commentaires"), existing: null }], automations: [{ name: pair("Useful comments", "Commentaires utiles"), trigger: { type: "cron", cron: "0 9 * * *" } }, ...(isFull ? [{ name: pair("Weekly review", "Revue de la semaine"), trigger: { type: "cron", cron: "0 8,18 * * 1,4" } }] : [])],
    warnings: [pair("A new account that only comments looks like spam. Publish at least 5 posts of your own first.", "Un nouveau compte qui ne fait que commenter ressemble à du spam. Publie d’abord au moins 5 posts à toi.")],
    publishing: opens ? [] : [{ network: "youtube", account: "acme", others: 3, own: isFull ? 20 : 0 }],
  } };
}
// ?browser: the project's own Chrome.
if (params.has("browser")) request = { ...request, kind: "browser", effect: { accounts: isFull ? [{ network: "YouTube", account: "acme" }, { network: "Instagram", account: "acme.studio.international" }, { network: "X", account: "" }] : [] } };
// ?social: an account added; ?social=remove: one removed; ?full: every case.
if (params.has("social")) {
  const added = { network: "instagram", handle: "acme", origin: "service", paidBy: null, publishesBy: "zernio" };
  const removed = { network: "instagram", handle: "acme.old", figuresSince: "2026-10-03", typedDays: 12, plannedPosts: 3, comments: true };
  const isRemoval = params.get("social") === "remove";
  request = { ...request, kind: "social", effect: {
    add: isRemoval ? [] : [added, ...(isFull ? [{ ...added, network: "x", handle: "acme_hq", origin: "folder", paidBy: "twitterapis", publishesBy: "unknown" }, { ...added, network: "linkedin", handle: "company/acme-international-marketing-and-partnerships-of-the-region", origin: "none", publishesBy: null }] : [])],
    remove: isRemoval || isFull ? [removed, ...(isFull ? [{ ...removed, network: "telegram", handle: "acme_news", figuresSince: null, typedDays: 0, plannedPosts: 0, comments: false }] : [])] : [],
  } };
}
window.opened = [];
window.addEventListener("noyau:navigate", (event) => window.opened.push(event.detail.url));
window.apiCalls = [];
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  if (url.endsWith("/refuse")) request = { ...request, status: "denied" };
  if (url.endsWith("/allow")) {
    if (params.has("moved") && request.digest === "first") {
      request = { ...request, digest: "second", isOutdated: true, effect: { ...request.effect, networks: [youtube({ ...off, account: "acme", isOn: true, dailyMax: 5 })] } };
      throw Object.assign(new Error("This setting changed since the request. Read the card again."), { status: 409, body: { code: "outdated" } });
    }
    request = { ...request, status: "done", ...(params.has("opens") ? { open: { run: "pbr-1" } } : {}) };
  }
  return options.method === "POST" ? { request } : { requests: [request] };
}
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";

function Harness() {
  const { pending, decide, deciding, errors, close } = useAgentRequests(api, "/api/change-requests", "s1");
  return <div className="agent-chat-feed" data-testid="feed" style={{ maxWidth: 760, margin: "0 auto", padding: 16, boxSizing: "border-box" }}>
    {pending.map((item) => <ChangeRequestCard key={`${item.id}:${item.digest}`} request={item} isBusy={deciding === item.id} error={errors[item.id]} onDecide={decide} onClose={close} />)}
  </div>;
}

createRoot(document.getElementById("root")).render(<Harness />);
