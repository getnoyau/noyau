// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { NotificationToasts } from "../apps/web/src/notification-toasts.jsx";
import { feedLoaded, setPushState, useFeed } from "../apps/web/src/notification-center.jsx";
import { AgentIcon, ProjectIcon } from "../apps/web/src/app/project-icons.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";

// Toasts with a fake server: agents finish, ask for approval, ask a question or hit their quota.
const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
if (params.get("persona")) localStorage.setItem("noyau:appearance", JSON.stringify({ persona: params.get("persona") }));
document.body.style.margin = "0";

const min = 60_000;
const projects = [{ id: "proj-atlas", name: "Atlas Web" }, { id: "proj-orbit", name: "Orbit" }];
let sessions = [
  { id: "s-atlas", name: "atlas.coder", assistant: "claude", projectId: "proj-atlas", canDrive: true, agentStatus: { state: "working", since: new Date(Date.now() - 4 * min).toISOString() } },
  { id: "s-orbit", name: "Orbit release notes writer with a long name", assistant: "codex", projectId: "proj-orbit", canDrive: true, agentStatus: { state: "available" } },
  { id: "s-helix", name: "helix", assistant: "codex", projectId: null, canDrive: true, agentStatus: { state: "working" } },
];
let feedItems = [];
let prompt = null;
window.apiCalls = [];
window.opened = [];

const add = (item) => {
  feedItems = [{ id: `ntf-${feedItems.length + 1}`, at: Date.now(), readAt: null, ...item }, ...feedItems];
  window.dispatchEvent(new Event("noyau:feed-refresh"));
};
const setState = (id, state) => {
  sessions = sessions.map((session) => (session.id === id ? { ...session, agentStatus: { ...session.agentStatus, state } } : session));
  window.dispatchEvent(new Event("demo:sessions"));
};
window.fireDone = (excerpt = "Paid in one tap is live on checkout: the button, the API route and 48 tests passed. The PR is ready for review.") => {
  setState("s-atlas", "available");
  add({ kind: "agent", title: "Atlas Web", body: excerpt, url: "/?session=s-atlas", target: { kind: "session", id: "s-atlas", state: "done", excerpt } });
};
window.fireApproval = (asked = {}) => {
  prompt = { fingerprint: "fp-1", question: "Bash command\n\nnpm run deploy:preview\n\nDo you want to proceed?", asked: { source: "call", key: "call:1", callId: "c1", kind: "command", name: "Bash", text: "npm run deploy:preview", purpose: "Put the preview online", isShortened: false, ...asked }, multi: false, steps: [], options: [{ index: 1, label: "Yes" }, { index: 2, label: "Yes, and don't ask again for npm run commands" }, { index: 3, label: "No, and tell Claude what to do differently" }] };
  setState("s-orbit", "waiting");
  add({ kind: "agent", title: "Orbit", body: "", url: "/?session=s-orbit", target: { kind: "session", id: "s-orbit", state: "waiting", ask: "approval", excerpt: "Claude needs your permission to use Bash" } });
};
window.fireQuestion = () => {
  setState("s-orbit", "waiting");
  add({ kind: "agent", title: "Orbit", body: "", url: "/?session=s-orbit", target: { kind: "session", id: "s-orbit", state: "waiting", ask: "question", excerpt: "Should the release notes mention the pricing change, or keep it for the blog post next week?" } });
};
window.fireLimited = () => { sessions = sessions.map((session) => (session.id === "s-helix" ? { ...session, agentStatus: { state: "limited", detail: "Codex 5-hour limit reached. Resets at 17:45." } } : session)); window.dispatchEvent(new Event("demo:sessions")); };
window.fireReminder = () => add({ kind: "reminder", title: "Launch plan", body: "Atlas", url: "/?view=notes&note=n-1", target: { kind: "note", id: "n-1" } });

async function api(url, options = {}) {
  window.apiCalls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
  const { pathname } = new URL(url, location.origin);
  if (pathname === "/api/notifications/feed") return { items: feedItems, unread: feedItems.filter((item) => !item.readAt).length, total: feedItems.length };
  if (pathname === "/api/notifications/feed/read") { const ids = JSON.parse(options.body || "{}").ids; feedItems = feedItems.map((item) => (!ids || ids.includes(item.id) ? { ...item, readAt: Date.now() } : item)); return { unread: 0 }; }
  if (pathname === "/api/sessions/s-atlas/changes") return { repo: true, files: 3, dirty: 2, commits: 1, onBranch: true, branch: "feat/paid-in-one-tap", added: 128, removed: 14 };
  if (pathname.endsWith("/changes")) return { repo: false };
  if (pathname.endsWith("/prompt")) return { prompt };
  if (pathname.endsWith("/prompt-answer")) { prompt = null; return { ok: true }; }
  if (pathname.endsWith("/message")) return { ok: true };
  throw new Error(`Unexpected ${pathname}`);
}

function App() {
  const [list, setList] = useState(sessions);
  useEffect(() => { const sync = () => setList(sessions); window.addEventListener("demo:sessions", sync); return () => window.removeEventListener("demo:sessions", sync); }, []);
  useEffect(() => { setPushState({ permission: "default" }); }, []);
  // The toasts never show what their first read of the feed holds: an event fired before it is lost. This effect runs after theirs.
  const feed = useFeed(api);
  useEffect(() => { if (feedLoaded()) window.toastsReady = true; }, [feed]);
  return <NotificationToasts api={api} sessions={list} projects={projects} onOpenAgent={(id) => window.opened.push(id)}
    renderProjectIcon={(project) => <ProjectIcon project={project} small/>} renderAgentIcon={(session) => <AgentIcon assistant={session.assistant} small/>}/>;
}

createRoot(document.getElementById("root")).render(<div style={{ height: "100dvh", background: "var(--ny-bg, var(--ny-surface))" }}><App/></div>);
