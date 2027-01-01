// SPDX-License-Identifier: AGPL-3.0-only
import { createMemoryDemo } from "./memory-demo.js";
import { demoData } from "./demo-data.js";
import { messageKeyOf } from "../i18n.js";
import { STATIC_DEMO, demoEmpty, demoHeavy, demoRequested, demoTheme } from "./demo-flags.js";
export { STATIC_DEMO, demoEmpty, demoHeavy, demoRequested, demoTheme };
import { createFilesDemo, demoFileResponse } from "./files-demo.js";
import { createEasyAddressDemo } from "./easy-address-demo.js";
import { createExposureDemo } from "./exposure-demo.js";
import { createSetupAccountsDemo } from "./setup-accounts-demo.js";
import { createGitDemo } from "./git-demo.js";
import { createPrReviewDemo } from "./pr-review-demo.js";
import { createNotesDemo } from "./notes-demo.js";
import { createRunnersDemo } from "./runners-demo.js";
import { adminDemo } from "./admin-demo.js";
import { localized } from "./demo-english.js";
import { STORY_SESSION, createStoryMemory, storyConversation } from "./story-demo.js";
import { startDemoTour } from "./demo-tour.js";
import { LANGUAGE } from "../i18n.js";
import { profileCacheKeyFor } from "../app/profile.js";
import { createMapDemo, demoScene, setDemoScene, withMachineScene } from "./map-demo.js";
import { skillsDemo, terminalScreen } from "./skills-demo.js";
import { createPlaybooksDemo } from "./playbooks-demo.js";
import { createCatalogueDemo } from "./catalogue-demo.js";
import { demoQuotaStats } from "./quota-stats-demo.js";
import { createReportsDemo } from "./reports-demo.js";
import { createMissionsDemo } from "./missions-demo.js";
import { createPlansDemo } from "./plans-demo.js";
import { createBrowserDemo } from "./browser-demo.js";
import { TASK_SCENE_STEPS, TEAM_ID, seededTeam, teamConversation, teamSessions, teamTodos } from "./team-demo.js";
import { applyThreadAction, organizeSnapshot } from "../../../../packages/shared/thread-lanes.js";
import { demoManagerAutonomy } from "./manager-demo.js";
import { demoArchives } from "./archives-demo.js";

// Thread organization in the demo: same rules as the server, applied in memory.
function demoOrganize(state, body, at) {
  let input = {};
  try { input = JSON.parse(body || "{}"); } catch {}
  const results = [];
  const entries = input.snapshots ? Object.entries(input.snapshots).map(([id, snapshot]) => [id, { type: "restore", snapshot }]) : (input.ids || []).map((id) => [id, input.action]);
  for (const [id, action] of entries) {
    const index = state.sessions.findIndex((item) => item.id === id);
    if (index < 0 || !action) continue;
    const current = state.sessions[index];
    const changes = applyThreadAction(current, action, at, state.sessions);
    state.sessions = state.sessions.map((item, position) => position === index ? { ...item, ...changes } : item);
    results.push({ id, previous: organizeSnapshot(current), thread: changes });
  }
  return { results };
}

// Demo mode: ?demo=1 turns it on (kept in localStorage), ?demo=0 turns it off.
// Every /api/* request is served locally from demo-data.js: nothing goes to the server.
const DEMO_MODELS = [
  { id: "opus", label: "Opus 5.6", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
  { id: "sonnet", label: "Sonnet 5.6", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
  { id: "haiku", label: "Haiku 5.5", efforts: ["low", "medium"], defaultEffort: "low" },
];
const DEMO_CODEX_MODELS = [{ id: "gpt-5.5", label: "GPT-5.5", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" }];


function demoEngineOptions(state, id) {
  const codex = state.sessions.find((item) => item.id === id)?.assistant === "codex";
  const models = codex ? DEMO_CODEX_MODELS : DEMO_MODELS;
  const defaults = codex ? { modelId: "gpt-5.5", effort: "high" } : { modelId: "sonnet", effort: "medium" };
  const chosen = state.engineChoices?.[id] || { model: codex ? "gpt-5.5" : "opus", effort: "high" };
  return { models, defaults, current: { ...chosen, label: models.find((item) => item.id === (chosen.model || defaults.modelId))?.label } };
}

const json = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const textFrom = (body) => { try { const value = JSON.parse(body || "{}"); return [value.text, value.message, value.prompt, value.input].find((item) => typeof item === "string" && item.trim()) || ""; } catch { return ""; } };

// Fake notification feed, kept in memory for the page's lifetime.
function demoFeed(state, at) {
  state.feed ||= { items: localized([
    { id: "demo-feed-1", kind: "agent", level: "info", target: { kind: "session", id: "demo-atlas-checkout", state: "done" }, title: "Atlas a terminé la revue du paiement", body: "3 fichiers modifiés, tests au vert", at: at - 4 * 60_000, readAt: null },
    { id: "demo-feed-4", kind: "agent", level: "info", target: { kind: "session", id: "demo-atlas-checkout", state: "review" }, title: "Atlas : 2 constats", body: "La page Remboursements promet 14 jours, la politique en dit 30 · Le total ignore les frais d'annulation tardive", url: "/?session=demo-atlas-checkout", at: at - 30 * 60_000, readAt: null },
    { id: "demo-feed-2", kind: "reminder", level: "action", title: "Rappel : relire la note Orbit", body: "Prévu à 14 h", at: at - 50 * 60_000, readAt: null },
    { id: "demo-feed-3", kind: "agent", level: "info", title: "Orbit attend une réponse", body: "Choix du fournisseur d'envoi", at: at - 3 * 3600_000, readAt: at - 2 * 3600_000 },
  ]) };
  const unread = state.feed.items.filter((item) => !item.readAt).length;
  return Object.assign(state.feed, { unread, total: state.feed.items.length });
}

// ?demo=empty: first install (no engine, project or agent), to check the empty screens.
export function emptyDemoData(data) {
  return { ...data, sessions: [], projects: [], quotas: {}, inbox: [], todos: [], conversations: {}, assistants: { codex: false, claude: false, antigravity: false, shell: true } };
}

// ?demo=heavy: very long names and lots of data, to check truncation and busy lists.
// Ticket fields on the first Atlas tasks: key, type, agent, branch, PR, idle flag and a pending proposal.
function heavyTaskLinks(index, session) {
  if (index > 3) return {};
  const key = `ATL-${index + 1}`;
  return {
    key, type: ["bug", "feature", "chore", "feature"][index],
    ...(index < 3 ? { sessionId: session?.id, sessionName: session?.name || "Claude", branch: `${key}-corriger-le-libelle-du-bouton-de-paiement` } : {}),
    ...(index === 0 ? { pr: { number: 128, state: "open", url: "https://example.test/acme/atlas/pull/128" }, proposal: { kind: "done", evidence: "Fin du tour : 3 fichiers modifiés, commit 4f2a9c1 sur la branche", at: new Date().toISOString() } } : {}),
    ...(index === 1 ? { pr: { number: 131, state: "merged" } } : {}),
    ...(index === 3 ? { stale: true, idleDays: 21 } : {}),
    ...(index === 0 ? { aiReview: { state: "changes", mode: "required", round: 1, maxRounds: 3, reviewer: { engine: "codex", model: "gpt-5.5" }, head: "4f2a9c1", counts: { blocker: 1, major: 1, minor: 1, nit: 0 }, summary: localized("Un remboursement peut être débité deux fois quand le prestataire de paiement dépasse le délai."), mergeBlocked: true, at: new Date().toISOString() } } : {}),
    ...(index === 2 ? { aiReview: { state: "approved", mode: "required", round: 2, maxRounds: 3, reviewer: { engine: "claude", model: "sonnet" }, head: "9c0d1e2", counts: { blocker: 0, major: 0, minor: 0, nit: 1 }, summary: localized("Le correctif est sûr et couvert par un test."), mergeBlocked: false, at: new Date().toISOString() } } : {}),
  };
}

// The server's built-in columns: the board demo shows work moving from "In progress" to review.
const DEMO_COLUMNS = [
  { id: "todo", name: "To do", kind: "todo", enabled: true },
  { id: "doing", name: "In progress", kind: "doing", enabled: true },
  { id: "review", name: "To review", kind: "review", enabled: true },
  { id: "done", name: "Done", kind: "done", enabled: true },
];
// What GET /api/todos/:id/git answers for the demo tasks, keyed by PR number (or branch without PR).
const DEMO_TASK_GIT = {
  214: { pr: { additions: 412, deletions: 37, checks: { state: "passed", total: 6, passed: 6, failed: 0, pending: 0 }, review: "REVIEW_REQUIRED" }, stage: "in-review" },
  201: { pr: { additions: 18, deletions: 9, checks: { state: "passed", total: 6, passed: 6, failed: 0, pending: 0 }, review: "APPROVED", mergeCommit: "9f2c4e1a7d" }, stage: "merged" },
  88: { pr: { additions: 236, deletions: 54, checks: { state: "pending", total: 4, passed: 2, failed: 0, pending: 2 }, review: null }, stage: "draft" },
  219: { pr: { additions: 168, deletions: 12, checks: { state: "failed", total: 5, passed: 4, failed: 1, pending: 0 }, review: "CHANGES_REQUESTED" }, stage: "ci-failed" },
  "HLX-7-cursor-docs": { diff: { additions: 96, deletions: 14, files: 4, ahead: 3 }, stage: "working" },
  "ATL-15-split-payment": { diff: { additions: 184, deletions: 22, files: 7, ahead: 4 }, stage: "working" },
};
export function demoTaskGit(todo) {
  if (!todo || (!todo.branch && !todo.pr?.number)) return null;
  const extra = DEMO_TASK_GIT[todo.pr?.number] || DEMO_TASK_GIT[todo.branch] || { stage: "started" };
  const pr = todo.pr?.number ? { number: todo.pr.number, url: todo.pr.url || null, state: todo.pr.state || "OPEN", mergeCommit: null, mergedAt: null, updatedAt: null, ...extra.pr } : null;
  return { branch: todo.branch || null, commit: pr?.mergeCommit || todo.commit || null, pr, diff: extra.diff || null, stage: extra.stage, checkedAt: new Date().toISOString() };
}
// Second-model review findings served by GET /api/todos/:id/review in the heavy demo.
const DEMO_REVIEW_FINDINGS = {
  changes: [
    { file: "apps/checkout/src/refunds/refund-service.ts", line: 142, endLine: 156, severity: "blocker", message: "Après un dépassement de délai du prestataire, la nouvelle tentative prend une nouvelle clé d'idempotence : un remboursement lent peut être débité deux fois. Réutilise la clé de la première tentative." },
    { file: "apps/checkout/src/payments/split-payment.ts", line: 58, endLine: null, severity: "major", message: "L'arrondi se fait par échéance : trois échéances de 33,33 EUR laissent 0,01 EUR impayé. Arrondis sur le total et reporte le reste sur la dernière échéance." },
    { file: "apps/checkout/src/refunds/refund-service.test.ts", line: null, endLine: null, severity: "minor", message: "Aucun test ne couvre le cas délai dépassé puis succès." },
  ],
  approved: [{ file: "apps/checkout/src/i18n/fr.json", line: 12, endLine: null, severity: "nit", message: "« Payer » pourrait devenir « Régler » pour suivre le reste du parcours." }],
};

const DEMO_TASK_SETTINGS = { defaultTaskMode: "kanban", staleDays: 14, autoClose: "merged" };
// Atlas is a Git repository still in Kanban mode: the Tasks view suggests Tickets.
const DEMO_PROJECT_TASKS = { atlas: { mode: "kanban", prefix: "ATL", backend: "noyau", codeRepo: true } };

export function heavyDemoData(data) {
  const long = "Refonte complète du tunnel de réservation multi-devises avec paiement fractionné";
  const projects = [...data.projects.map((project, index) => index === 0 ? { ...project, taskReview: { mode: "required", maxRounds: 3, autoMerge: false }, gitRemote: { provider: "github", repo: "demo/atlas", host: "github.com", login: "camille-demo" }, name: "Atlas Réservations Internationales Entreprise", description: `${project.description} pour les agences, les hôtels partenaires et les clients professionnels` } : project),
    ...Array.from({ length: 8 }, (_, index) => ({ id: `extra-${index}`, name: `Projet client ${index + 1} avec un nom assez long`, description: "Maintenance et évolutions", rootPath: `~/code/extra-${index}`, canEdit: true }))];
  const byId = Object.fromEntries(projects.map((project) => [project.id, project]));
  const base = data.sessions[0];
  const states = [["working", "Working"], ["waiting", "Waiting for you"], ["available", "Available"], ["limited", "Limit reached"]];
  const extra = Array.from({ length: 36 }, (_, index) => {
    const projectId = projects[index % projects.length].id;
    const [state, label] = states[index % states.length];
    return { ...base, id: `demo-heavy-${index}`, name: index % 3 ? `${long} (${index + 1})` : `Agent ${index + 1}`, projectId, project: { name: byId[projectId].name }, favorite: false, threadRank: undefined,
      assistant: ["claude", "codex", "gemini"][index % 3], agentStatus: { state, label }, description: index % 2 ? `${long}, avec des tests et une documentation pour chaque étape du parcours` : "",
      activityAt: new Date(Date.now() - (index * 37 + 5) * 60000).toISOString() };
  });
  const sessions = [...data.sessions.map((session) => ({ ...session, project: session.projectId ? { name: byId[session.projectId].name } : null })), ...extra];
  const todos = [...data.todos, ...Array.from({ length: 40 }, (_, index) => ({ ...data.todos[1], id: `demo-heavy-todo-${index}`, text: index % 2 ? `${long} : vérifier chaque écran (${index + 1})` : `Tâche ${index + 1}`, status: ["todo", "review", "done"][index % 3], projectId: projects[index % projects.length].id }))];
  // Atlas: long titles, priorities, unread comments and subfolders, like a real busy project.
  const atlas = projects[0].id;
  const comment = (index) => ({ id: `demo-heavy-comment-${index}`, text: "Vu sur la recette, à reprendre.", author: "Claude", createdAt: data.todos[0].createdAt });
  const subFolders = [{ id: "demo-folder-atlas-payment", name: "Paiement et facturation", projectId: null, parentId: `demo-folder-${atlas}` }, { id: "demo-folder-atlas-mobile", name: "Application mobile", projectId: null, parentId: `demo-folder-${atlas}` }];
  todos.push(...Array.from({ length: 10 }, (_, index) => ({ ...data.todos[1], id: `demo-heavy-atlas-${index}`, projectId: atlas, status: "todo",
    folderId: index % 3 === 1 ? subFolders[0].id : index % 3 === 2 ? subFolders[1].id : undefined,
    text: index % 2 ? `${long} : contrôler les montants, les taxes locales et les reçus envoyés par courriel à chaque étape (${index + 1})` : `Corriger le libellé du bouton de paiement (${index + 1})`,
    priority: ["high", "medium", "low"][index % 3], unread: index % 4 === 0 ? 1 : 0, comments: index % 2 ? [comment(index)] : [], ...heavyTaskLinks(index, data.sessions[0]) })));
  const profile = { ...data.profile, name: "Alexandra-Maximilienne de la Fontaine-Dubois" };
  return { ...data, profile, projects, sessions, todos, todoFolders: [...projects.map((project) => ({ id: `demo-folder-${project.id}`, name: project.name, projectId: project.id, parentId: null })), ...subFolders] };
}

// Routeur pur, testable sans navigateur.
export function createDemoRouter(data = demoData(), now = () => Date.now()) {
  const story = storyConversation(now());
  const state = { ...data, conversations: { ...data.conversations, [STORY_SESSION]: story.messages }, contextEvents: { [STORY_SESSION]: story.contextEvents } };
  const storyMemory = createStoryMemory({ now: now() });
  const projectMemory = createMemoryDemo({ now: now() });
  // A session working on a ticket shows the ticket's branch, not the sample repository's.
  const branchFor = (sessionId) => state.todos?.find((todo) => todo.sessionId === sessionId && todo.branch)?.branch || null;
  const git = createGitDemo({ now: now(), branchFor });
  const prReviewDemo = createPrReviewDemo();
  const runners = createRunnersDemo({ now: now() });
  const notesDemo = createNotesDemo({ me: data.profile?.id, now: now() });
  const filesDemo = createFilesDemo({ now: now() });
  const catalogueDemo = createCatalogueDemo({ project: (id) => state.projects.find((project) => project.id === id) || null });
  const playbooksDemo = createPlaybooksDemo({ now, project: (id) => state.projects.find((project) => project.id === id) || null });
  const reportsDemo = createReportsDemo({ now, sessions: () => state.sessions });
  const plansDemo = createPlansDemo({ now });
  const missionsDemo = createMissionsDemo({ now, projects: () => state.projects });
  const browserDemo = createBrowserDemo({ now });
  // Same counts the server ships with each project card.
  const demoTrackingCounts = (id) => {
    const { boards } = reportsDemo(id);
    const dates = boards.flatMap((board) => board.reports.map((report) => report.date)).sort().reverse();
    return { kpis: boards.reduce((sum, board) => sum + board.kpis.length, 0), reports: dates.length, latestReportAt: dates[0] || null };
  };
  // Team launched from the dialog, or seeded by the showcase renderer (same team across its clips).
  const launchTeam = ({ topic, members = [], projectId, capPercent = null }) => {
    const agents = teamSessions({ topic, members, projectId, projects: state.projects, now: now() });
    state.sessions = [...agents, ...state.sessions.filter((item) => !item.id.startsWith("demo-team-"))];
    state.team = { id: TEAM_ID, topic, projectId: agents[0]?.projectId, members: agents.map((agent) => ({ name: agent.name, sessionId: agent.id })), capPercent, state: "active", measure: capPercent ? { status: "ok", percent: 1 } : null };
    return agents;
  };
  const seed = typeof localStorage !== "undefined" ? seededTeam(localStorage) : null;
  if (seed) launchTeam(seed);
  // Showcase "deliver" clip: the checkout agent starts idle so the request is sent at once, not queued.
  const statusOf = {};
  const setStatus = (id, value, label) => { statusOf[id] = { state: value, label: localized(label) }; };
  let deliverSeed = null;
  try { deliverSeed = typeof localStorage !== "undefined" && localStorage.getItem("noyau:demo-scene") === "deliver"; } catch {}
  if (deliverSeed) { setDemoScene("deliver", now()); setStatus("demo-atlas-checkout", "available", "Disponible"); }
  const withStatus = (list) => (Object.keys(statusOf).length ? list.map((item) => (statusOf[item.id] ? { ...item, agentStatus: statusOf[item.id] } : item)) : list);
  const sceneElapsed = (name) => { const current = demoScene(); return current?.name === name ? now() - current.at : null; };
  const mapDemo = createMapDemo({ sessions: () => state.sessions, map: (project) => state.map(project), now });
  // Same machine as demoSetupStatus: WireGuard VPN already chosen, interface stopped, ZeroTier connected, cloudflared missing.
  const exposure = createExposureDemo({
    mode: "vpn", port: 4300, httpsPort: 4443, lan: ["192.168.1.42"], vpn: [{ address: "10.147.17.4", kind: "zerotier" }],
    wireguard: { installed: true, interfaceUp: false }, cloudflare: { installed: false, running: false },
    admins: [{ name: data.profile?.name || "Admin", passkeys: 1 }],
  });
  const easyAddress = createEasyAddressDemo({}, { now });
  const setupAccounts = createSetupAccountsDemo();
  // Settings > Accounts and engines: automatic switching and subscriptions, without a real account.
  // Built-in order first (codex > claude > antigravity); a saved order is kept in state.subscriptionOrder.
  const demoSubscriptions = (state) => {
    const items = [["codex:primary", "codex", null, null, 64], ["claude:demo-pro", "claude", "demo-pro", "Pro", 82], ["claude:demo-max", "claude", "demo-max", "Max", 12], ["antigravity", "antigravity", null, null, null]]
      .map(([key, engine, accountId, name, left]) => ({ key, engine, accountId, name, left, enabled: !(state.disabledSubscriptions || {})[key] }));
    const order = state.subscriptionOrder || [];
    const at = (item) => (order.includes(item.key) ? order.indexOf(item.key) : order.length);
    return { autoSwitch: state.autoSwitch || "account", modes: ["off", "account", "engine"], accountsAvailable: true, customOrder: Boolean(state.subscriptionOrder), items: [...items].sort((a, b) => at(a) - at(b)) };
  };
  const route = function route(method, url, body) {
    const parsed = typeof FormData !== "undefined" && body instanceof FormData ? body : (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
    const gitReply = git(method, url, parsed);
    if (gitReply !== undefined) return gitReply;
    const runnersReply = runners(method, url, parsed);
    if (runnersReply !== undefined) return runnersReply;
    const notesReply = notesDemo(method, url, parsed);
    if (notesReply !== undefined) return notesReply;
    const projectMemoryReply = projectMemory(method, url, parsed);
    if (projectMemoryReply !== undefined) return projectMemoryReply;
    const memoryReply = storyMemory(method, url);
    if (memoryReply !== undefined) return memoryReply;
    const filesReply = filesDemo(method, url, parsed);
    if (filesReply !== undefined) return filesReply;
    const playbooksReply = playbooksDemo(method, url, parsed);
    if (playbooksReply !== undefined) return playbooksReply;
    const plansReply = plansDemo(method, url, parsed);
    if (plansReply !== undefined) return plansReply;
    const browserReply = browserDemo(method, url, parsed);
    if (browserReply !== undefined) return browserReply;
    const mapReply = mapDemo(method, url);
    if (mapReply !== undefined) return mapReply;
    const exposureReply = exposure(method, url, parsed);
    if (exposureReply !== undefined) return exposureReply;
    const easyReply = easyAddress(method, url, parsed);
    if (easyReply !== undefined) return easyReply;
    const accountsReply = setupAccounts(method, url, parsed);
    if (accountsReply !== undefined) return accountsReply;
    // Voice: dictation targets one agent; the browser mic feeds the level meter, nothing is transcribed.
    const voicePath = new URL(url, "http://demo.local").pathname;
    state.voice ||= { installed: true, enabled: false, listening: false, dictation: null };
    if (voicePath === "/api/voice" && method === "GET") return state.voice;
    if (voicePath === "/api/voice/dictation" && method === "POST") {
      const input = parsed;
      state.voice = { ...state.voice, enabled: Boolean(input.enabled), listening: Boolean(input.enabled), dictation: input.enabled ? input.sessionId : null, source: "browser" };
      return state.voice;
    }
    if (voicePath === "/api/voice/start" && method === "POST") return (state.voice = { ...state.voice, enabled: true, listening: true, dictation: null });
    if (voicePath === "/api/voice/stop" && method === "POST") return (state.voice = { ...state.voice, enabled: false, listening: false, dictation: null });
    const catalogueReply = catalogueDemo(method, url, parsed);
    if (catalogueReply !== undefined) return catalogueReply;
    const skillsReply = skillsDemo(method, url, state.sessions, now());
    if (skillsReply !== undefined) {
      if (skillsReply.scopes) {
        const global = skillsReply.scopes.find((scope) => scope.kind === "global");
        const extra = catalogueDemo.rowsIn("global", now());
        if (global && extra.length) return { ...skillsReply, scopes: skillsReply.scopes.map((scope) => (scope === global ? { ...scope, skills: [...scope.skills, ...extra] } : scope)) };
      }
      return skillsReply;
    }
    const adminReply = adminDemo(state, method, url, parsed, now);
    if (adminReply !== undefined) return adminReply;
    const prReviewReply = prReviewDemo(state, method, url, parsed);
    if (prReviewReply !== undefined) return prReviewReply;
    const { pathname } = new URL(url, "http://demo.local");
    const remoteAccess = method === "GET" && pathname.match(/^\/api\/(sessions|projects)\/([^/]+)\/remote-access$/);
    if (remoteAccess) {
      const isSession = remoteAccess[1] === "sessions";
      const item = (isSession ? state.sessions : state.projects).find((entry) => entry.id === decodeURIComponent(remoteAccess[2]));
      const project = isSession ? state.projects.find((entry) => entry.id === item?.projectId) : item;
      const folder = `/home/camille/code/${project?.id || "atelier"}`;
      return { kind: isSession ? "session" : "project", name: item?.name || "", canShip: isSession, git: { remote: `https://github.com/demo/${project?.id || "atelier"}.git`, branch: (isSession && branchFor(item?.id)) || "feat/remises", base: "main", onBase: false, dirty: 4, ahead: 1, pushed: false }, shell: { path: folder, user: "camille", host: "atelier-pc", target: null, tmux: isSession ? { session: item?.id, tmpdir: null } : null } };
    }
    const session = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/([^/]+))?$/);
    // Account deletion shown to the reviewer: nothing is erased, the app goes back to the first screen.
    if (method === "DELETE" && pathname === "/api/auth/account") return { ok: true };
    const missionAnswer = method === "POST" && pathname.match(/^\/api\/projects\/[^/]+\/tracking\/([^/]+)\/features\/([^/]+)\/answer$/);
    if (missionAnswer) { missionsDemo.answer(decodeURIComponent(missionAnswer[1]), decodeURIComponent(missionAnswer[2])); return { told: true }; }
    // Face ID in the store demo: the native vault approves, the demo server opens the same profile.
    if (method === "POST" && pathname === "/api/auth/biometric/session") return { profile: state.profile };
    if (method === "GET") {
      if (pathname === "/api/auth/session") return { authenticated: true, profile: state.profile };
      if (pathname === "/api/auth/profiles") return { profiles: [], picker: false, signup: "closed", setupNeeded: false, oidc: { enabled: false, providerName: "SSO" } };
      if (pathname === "/api/admin/oidc") return { enabled: false, providerName: "Authentik", issuer: "", clientId: "", hasClientSecret: false, scopes: "openid email profile", provisioning: "existing", allowedDomains: [], callbackUrl: `${location.origin}/api/auth/oidc/callback` };
      if (pathname === "/api/admin/oidc/link-requests") return { requests: [] };
      if (pathname === "/api/admin/google") return { configured: false, clientId: "", hasClientSecret: false, clientType: "web", testing: true, redirectOrigin: location.origin, webRedirectUri: `${location.origin}/api/google/oauth/callback`, desktopRedirectUri: "http://127.0.0.1", linkedAccounts: 0, updatedAt: null };
      if (pathname === "/api/auth/sessions") return { sessions: [{ id: "demo", device: "Chrome · Linux", address: "127.0.0.x", lastSeenAt: Date.now(), remember: true, current: true }] };
      if (pathname === "/api/profiles") return { profiles: [state.profile], activeProfileId: state.profile.id };
      if (pathname === "/api/sessions") return { sessions: withStatus(state.sessions), quotas: state.quotas || {}, assistants: state.assistants || {} };
      if (pathname === "/api/projects") return { projects: state.projects.map((project) => ({ ...project, tracking: demoTrackingCounts(project.id) })) };
      const reports = pathname.match(/^\/api\/projects\/([^/]+)\/reports$/);
      if (reports) return reportsDemo(decodeURIComponent(reports[1]));
      if (pathname === "/api/modules") return { modules: [], proposals: [] };
      if (pathname === "/api/missions") return missionsDemo.list();
      if (pathname === "/api/missions/attention") return missionsDemo.attention();
      const board = pathname.match(/^\/api\/projects\/([^/]+)\/tracking\/([^/]+)$/);
      if (board) return missionsDemo.board(decodeURIComponent(board[1]), decodeURIComponent(board[2]));
      if (pathname === "/api/inbox") return { items: state.inbox };
      if (pathname === "/api/teams") { const projectId = new URL(url, "http://demo.local").searchParams.get("projectId"); return { teams: state.team && (!projectId || projectId === state.team.projectId) ? [state.team] : [] }; }
      const taskGit = pathname.match(/^\/api\/todos\/([^/]+)\/git$/);
      if (taskGit) return { git: demoTaskGit(state.todos.find((item) => item.id === decodeURIComponent(taskGit[1]))) };
      const reviewOf = pathname.match(/^\/api\/todos\/([^/]+)\/review$/);
      if (reviewOf) {
        const todo = state.todos.find((item) => item.id === decodeURIComponent(reviewOf[1]));
        return { review: todo?.aiReview ? { ...todo.aiReview, branch: todo.branch || null, base: "main", findings: localized(DEMO_REVIEW_FINDINGS[todo.aiReview.state] || []) } : null };
      }
      if (pathname === "/api/todos") return { todos: state.team ? [...(sceneElapsed("tasks") != null ? teamTodos(state.sessions, sceneElapsed("tasks"), now(), TASK_SCENE_STEPS) : teamTodos(state.sessions, sceneElapsed("team"), now())), ...state.todos] : state.todos, folders: state.todoFolders || [], columns: DEMO_COLUMNS, taskSettings: DEMO_TASK_SETTINGS, projectTasks: DEMO_PROJECT_TASKS };
      // ?setup=first : premier lancement, l'assistant d'installation s'ouvre à la place de l'accueil.
      if (pathname === "/api/config") return { setupCompleted: new URLSearchParams(location.search).get("setup") !== "first", workspaceRoot: "~/projects", homeWidgets: state.allowedWidgets || { weather: true, sensors: true, resources: true }, modules: { projects: true, todos: true, budget: false } };
      if (pathname === "/api/setup/status") return demoSetupStatus(state, setupAccounts);
      if (pathname === "/api/weather") return { temperature: 14, apparentTemperature: 12, code: 2, isDay: true };
      if (pathname === "/api/system/power") return { sleeping: false, canSleep: false, featureEnabled: true, workingAgents: [{ id: "demo-atlas-checkout" }], runningContainersCount: 3, pausedContainers: [], schedule: state.powerSchedule || { enabled: false, start: "00:00", end: "07:30" } };
      if (pathname === "/api/config/context-compact") return state.compact || { enabled: false, thresholdTokens: 200000, admin: true };
      if (pathname === "/api/config/terse-replies") return state.terse || { enabled: false, admin: true };
      if (pathname === "/api/config/memory-level") return state.memoryLevel || { level: "balanced", admin: true };
      if (pathname === "/api/memory-requests") return { requests: [] };
      if (pathname === "/api/config/core-agent") return state.coreAgent || { enabled: true, admin: true, agent: null };
      if (pathname === "/api/system/hardware") return state.hardware || {};
      if (pathname === "/api/system/resources") return state.resources || {};
      if (pathname === "/api/quota-stats") return demoQuotaStats(url, { now: now(), sessions: state.sessions, projects: state.projects });
      if (pathname === "/api/quota-forecast") {
        const agents = Math.min(Math.max(Number(new URL(url, "http://demo.local").searchParams.get("agents")) || 1, 1), 20);
        return { agents, available: true, reason: null, providers: [{ provider: "claude", basis: 14, perAgent: { low: 3, typical: 5, high: 9 }, total: { low: 3 * agents, typical: 5 * agents, high: 9 * agents } }] };
      }
      if (pathname === "/api/projects/orbit/chat") return { messages: demoProjectChat(now()), pending: false };
      if (pathname === "/api/map") return withMachineScene(state.map(new URL(url, "http://demo.local").searchParams.get("project")), now());
      if (pathname === "/api/agents/archives") return { archives: demoArchives(now()), limit: 100 };
      if (pathname === "/api/notifications/feed") return demoFeed(state, now());
      // Gateway: off, with no provider or key (complete shapes, the screen reads models.length and policy.profiles).
      if (pathname === "/api/gateway/status") return { enabled: false, maxBodyMb: 8, admin: state.profile.role === "admin", rule: { models: null, rpm: null, tokensPerDay: null }, tokensToday: 0, models: [] };
      if (pathname === "/api/gateway/keys") return { keys: [] };
      if (pathname === "/api/gateway/usage" || pathname === "/api/gateway/admin/usage") return { days: 7, totals: { requests: 0, errors: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, durationMs: 0 }, byProfile: [], byModel: [], byKey: [], recent: [] };
      if (pathname === "/api/gateway/admin/overview") return { policy: { enabled: false, maxBodyMb: 8, roles: { admin: { models: null, rpm: null, tokensPerDay: null }, user: { models: null, rpm: 60, tokensPerDay: 1_000_000 } }, profiles: {} }, providers: [], models: [], profiles: [{ id: state.profile.id, name: state.profile.name, role: "admin", disabled: false }], keys: [] };
      if (pathname === "/api/noyau-home") return { phase: "unpaired", name: "atelier", relay: "https://relay.getnoyau.com" };
      if (pathname === "/api/admin/ollama") return { enabled: true, mode: "cpu", status: { reachable: true, version: "0.12.3" }, config: { baseUrl: "http://127.0.0.1:11434", custom: false, hasKey: false }, models: [{ name: "qwen3:8b", parameterSize: "8.2B", size: 5225388164, family: "qwen3", quantization: "Q4_K_M", contextLength: 40960 }, { name: "llama3.2:3b", parameterSize: "3.2B", size: 2019393189, family: "llama", quantization: "Q4_K_M", contextLength: 131072 }], pulls: [], suggestions: [] };
      // Accounts and engines: two engines detected, no extra account (empty state shown as is).
      if (pathname === "/api/engine-registry") return { canInstall: false, engines: [
        { id: "opencode", label: "OpenCode", installed: true, version: "1.4.2", auth: { state: "connected" } },
        { id: "gemini", label: "Gemini CLI", installed: false, installable: true, installLabel: "npm" }] };
      if (pathname === "/api/claude-accounts" || pathname === "/api/codex-accounts") return { accounts: [] };
      if (pathname === "/api/engine-accounts") return { engines: [], guided: false, accounts: [] };
      if (/^\/api\/sessions\/[^/]+\/engine-account$/.test(pathname)) return { engine: null, current: null, accounts: [] };
      if (pathname === "/api/subscriptions") return demoSubscriptions(state);
      if (pathname === "/api/jira") return { account: null, allowPrivate: false };
      if (pathname === "/api/thread-settings") return { settings: state.threadSettings || { autoSettleDays: 7, workingSection: true } };
      // Composer model picker: a few fake models; the choice lives as long as the page.
      if (session?.[2] === "engine-options") return demoEngineOptions(state, decodeURIComponent(session[1]));
      if (session?.[2] === "conversation" && session[1] === "demo-team-1" && state.team) { const messages = sceneElapsed("tasks") != null ? teamConversation(state.sessions, sceneElapsed("tasks"), now(), "tasks") : teamConversation(state.sessions, sceneElapsed("team"), now()); return { available: true, messages, total: messages.length, contextEvents: [] }; }
      if (session?.[2] === "conversation") return { available: true, tools: state.conversationTools?.[decodeURIComponent(session[1])] || [], messages: state.conversations[decodeURIComponent(session[1])] || [], total: (state.conversations[decodeURIComponent(session[1])] || []).length, contextEvents: state.contextEvents[decodeURIComponent(session[1])] || [], autonomy: demoManagerAutonomy(state, decodeURIComponent(session[1]), now()) };
      return {};
    }
    if (method === "POST" && session?.[2] === "engine-options") {
      const id = decodeURIComponent(session[1]);
      state.engineChoices = { ...state.engineChoices, [id]: { model: parsed.model || null, effort: parsed.effort || null } };
      return demoEngineOptions(state, id);
    }
    if (pathname === "/api/config/context-compact" && method === "PUT") return (state.compact = { enabled: false, thresholdTokens: 200000, admin: true, ...state.compact, ...parsed });
    if (pathname === "/api/config/terse-replies" && method === "PUT") return (state.terse = { admin: true, enabled: Boolean(parsed.enabled) });
    if (pathname === "/api/config/memory-level" && method === "PUT") return (state.memoryLevel = { admin: true, level: parsed.level });
    if (pathname === "/api/config/core-agent" && method === "PUT") return (state.coreAgent = { admin: true, agent: null, enabled: Boolean(parsed.enabled) });
    if (pathname === "/api/system/power/schedule" && method === "PATCH") { state.powerSchedule = { enabled: false, start: "00:00", end: "07:30", ...state.powerSchedule, ...parsed }; return { schedule: state.powerSchedule }; }
    if (pathname === "/api/auto-switch" && method === "PUT") { state.autoSwitch = parsed.mode; return { autoSwitch: state.autoSwitch }; }
    if (pathname === "/api/subscriptions/order" && method === "PUT") { state.subscriptionOrder = Array.isArray(parsed.keys) && parsed.keys.length ? parsed.keys : null; return demoSubscriptions(state); }
    if (pathname.startsWith("/api/subscriptions/") && method === "PUT") { const key = decodeURIComponent(pathname.slice(19)); state.disabledSubscriptions = { ...(state.disabledSubscriptions || {}), [key]: parsed.enabled === false }; return demoSubscriptions(state); }
    if (pathname === "/api/setup/phone-seen") { state.phoneSeenAt ||= new Date(now()).toISOString(); return { phoneSeenAt: state.phoneSeenAt }; }
    if (pathname === "/api/setup/tour-seen") return { seen: method !== "GET" };
    if (pathname === "/api/setup") return { ok: true };
    if (pathname === "/api/agent-tools/team" && method === "POST") {
      const agents = launchTeam({ topic: String(parsed.topic || "").trim(), projectId: parsed.projectId, capPercent: parsed.capPercent ?? null,
        members: (parsed.members || []).map((member) => ({ name: member.name, task: member.task, assistant: member.assistant || parsed.assistant })) });
      return { success: true, topic: state.team.topic, agents, team: { id: TEAM_ID, capPercent: state.team.capPercent } };
    }
    const layoutPath = pathname.match(/^\/api\/projects\/([^/]+)\/layout$/);
    if (layoutPath && method === "PUT") {
      const id = decodeURIComponent(layoutPath[1]);
      state.projects = state.projects.map((project) => project.id === id ? { ...project, layout: parsed } : project);
      return { project: state.projects.find((project) => project.id === id) };
    }
    const managerPath = pathname.match(/^\/api\/projects\/([^/]+)\/manager$/);
    if (managerPath && method === "PUT") {
      const id = decodeURIComponent(managerPath[1]);
      const previous = state.projects.find((project) => project.id === id)?.manager;
      const nextReviewAt = new Date(now() + (parsed.cadenceHours || previous?.cadenceHours || 24) * 3600_000).toISOString();
      const manager = parsed.sessionId === null ? null : { cadenceHours: 24, prepareFixes: false, level: "normal", isPaused: false, isRunning: false, ...previous, ...parsed, nextReviewAt };
      state.projects = state.projects.map((project) => (project.id === id ? { ...project, manager } : project));
      const autonomous = { mission: true, isManager: true, paused: false, cycleRunning: false };
      state.sessions = state.sessions.map((item) => (item.id === manager?.sessionId ? { ...item, autonomous } : item.id === previous?.sessionId ? { ...item, autonomous: null } : item));
      return { manager };
    }
    const autonomyPath = pathname.match(/^\/api\/sessions\/([^/]+)\/autonomy(\/cycle)?$/);
    const managed = autonomyPath && state.projects.find((project) => project.manager?.sessionId === decodeURIComponent(autonomyPath[1]));
    if (managed) {
      const { paused: isPaused = managed.manager.isPaused, level = managed.manager.level, mission } = parsed;
      const manager = { ...managed.manager, isPaused, level, ...mission, isRunning: managed.manager.isRunning || Boolean(autonomyPath[2]) };
      state.projects = state.projects.map((project) => (project.id === managed.id ? { ...project, manager } : project));
      state.sessions = state.sessions.map((item) => (item.id === manager.sessionId ? { ...item, autonomous: { ...item.autonomous, paused: isPaused, cycleRunning: manager.isRunning } } : item));
      return { autonomy: demoManagerAutonomy(state, manager.sessionId, now()) };
    }
    // The demo's free Codex reset: spent once, then gone from the quota row.
    if (pathname === "/api/quotas/codex/reset" && method === "POST") {
      const codex = state.quotas?.codex;
      if (!codex?.limitResets?.left) return { outcome: "noCredit", quotas: state.quotas || {} };
      state.quotas = { ...state.quotas, codex: { ...codex, limitResets: null, windows: codex.windows.map((window) => ({ ...window, remainingPercent: 100 })) } };
      return { outcome: "reset", quotas: state.quotas };
    }
    if (pathname === "/api/sessions" && method === "POST") {
      const project = state.projects.find((item) => item.id === parsed.projectId);
      const session = { id: `demo-new-${state.sessions.length + 1}-${now().toString(36)}`, name: String(parsed.name || "").trim() || "Agent", assistant: parsed.assistant || "claude", projectId: project?.id || null, project: project ? { name: project.name } : null,
        managed: true, canEdit: true, createdAt: new Date(now()).toISOString(), activityAt: new Date(now()).toISOString(), agentStatus: { state: "working", label: "Travail" } };
      state.sessions = [session, ...state.sessions];
      if (parsed.prompt) state.conversations[session.id] = [{ direction: "in", kind: "founder", text: String(parsed.prompt), at: now() }];
      return { session };
    }
    // Project window: name, options and the logo picked among the project's images.
    const edited = method === "PATCH" && pathname.match(/^\/api\/projects\/([^/]+)$/);
    const editedProject = edited && state.projects.find((item) => item.id === decodeURIComponent(edited[1]));
    if (editedProject) {
      const autoLogoUrl = editedProject.autoLogoUrl || editedProject.logoUrl;
      const pick = "logoPath" in parsed ? parsed.logoPath || null : editedProject.logoPath || null;
      const next = { ...editedProject, ...Object.fromEntries(["name", "rootPath", "todoTracking", "defaultPermissionMode", "permissionPreset", "agentSecrets", "finishRules", "autoMode", "trustedCommands", "agentIsolation", "strictSandbox", "sharing"].filter((key) => key in parsed).map((key) => [key, parsed[key]])), autoLogoUrl, logoPath: pick, logoUrl: (pick && playbooksDemo.imageUrl(editedProject.id, pick)) || autoLogoUrl };
      if (parsed.permissionPreset) next.nativeAutoMode = parsed.permissionPreset !== "free";
      // Same cleaning as the server: lowercase host names, no scheme, no path.
      if (parsed.strictSandbox) next.strictSandbox = { on: parsed.strictSandbox.on === true, hosts: String(parsed.strictSandbox.hosts || "").split(/[\s,]+/).map((host) => host.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean) };
      state.projects = state.projects.map((item) => (item.id === next.id ? next : item));
      return { project: next };
    }
    if (pathname === "/api/projects" && method === "POST") {
      const project = { id: `demo-project-${state.projects.length + 1}`, name: String(parsed.name || "").trim() || "Projet", rootPath: parsed.rootPath || null, shared: Boolean(parsed.shared), todoTracking: parsed.todoTracking !== false, createdAt: new Date(now()).toISOString() };
      state.projects = [...state.projects, project];
      return { project };
    }
    // Profile photo: kept in the page, nothing is sent.
    if (pathname === `/api/profiles/${state.profile.id}/avatar` && method === "POST") { const file = parsed instanceof FormData ? parsed.get("avatar") : null; if (file) state.profile.avatarUrl = URL.createObjectURL(file); return { profile: state.profile, avatarUrl: state.profile.avatarUrl }; }
    if (pathname === `/api/profiles/${state.profile.id}/avatar` && method === "DELETE") { state.profile.avatarUrl = null; return { profile: state.profile, avatarUrl: null }; }
    if (pathname === `/api/profiles/${state.profile.id}` && method === "PATCH") { if (parsed.homeWidgets) state.profile.homeWidgets = { ...state.profile.homeWidgets, ...parsed.homeWidgets }; return { profile: state.profile }; }
    if (pathname === "/api/config/home-widgets") { state.allowedWidgets = { ...(state.allowedWidgets || { weather: true, sensors: true, resources: true }), ...parsed.homeWidgets }; return { homeWidgets: state.allowedWidgets }; }
    if (pathname === "/api/threads/organize") return demoOrganize(state, body, now());
    if (pathname === "/api/notifications/feed/read") { const ids = parsed.ids ? new Set(parsed.ids) : null; demoFeed(state, now()).items.forEach((item) => { if (!ids || ids.has(item.id)) item.readAt ||= now(); }); return demoFeed(state, now()); }
    const feedItem = pathname.match(/^\/api\/notifications\/feed(?:\/([^/]+))?$/);
    if (feedItem && method === "DELETE") { const all = demoFeed(state, now()); all.items = feedItem[1] ? all.items.filter((item) => item.id !== decodeURIComponent(feedItem[1])) : all.items.filter((item) => !item.readAt); return demoFeed(state, now()); }
    const todo = pathname.match(/^\/api\/todos\/([^/]+)$/);
    if (todo && (method === "PATCH" || method === "DELETE")) {
      const id = decodeURIComponent(todo[1]);
      state.todos = method === "DELETE" ? state.todos.filter((item) => item.id !== id)
        : state.todos.map((item) => {
          if (item.id !== id) return item;
          const next = { ...item, ...parsed, completed: (parsed.status || item.status) === "done", activityAt: new Date(now()).toISOString() };
          // Like the server: a done task or a dismissed proposal drops the « Semble terminée » bar.
          if (next.completed || parsed.proposal === null) delete next.proposal;
          return next;
        });
      return { todos: state.todos, folders: state.todoFolders || [], columns: DEMO_COLUMNS, taskSettings: DEMO_TASK_SETTINGS, projectTasks: DEMO_PROJECT_TASKS };
    }
    if (pathname === "/api/todos" && method === "POST" && parsed.text) {
      const at = new Date(now()).toISOString();
      const created = { id: `demo-todo-${now().toString(36)}`, status: "todo", priority: "medium", comments: [], unread: 0, ...parsed, completed: parsed.status === "done", createdAt: at, activityAt: at };
      state.todos = [created, ...state.todos];
      return { ...route("GET", new URL("/api/todos", location.origin)), todo: created };
    }
    if (pathname === "/api/todos/seen" && method === "POST") {
      const ids = new Set(parsed.ids || []);
      state.todos = state.todos.map((item) => ids.has(item.id) ? { ...item, unread: 0 } : item);
    }
    const moved = method === "POST" && pathname.match(/^\/api\/todos\/([^/]+)\/move$/);
    if (moved) {
      const id = decodeURIComponent(moved[1]);
      const from = state.todos.findIndex((item) => item.id === id);
      if (from >= 0) {
        const list = [...state.todos];
        const [item] = list.splice(from, 1);
        const before = parsed.beforeId ? list.findIndex((other) => other.id === parsed.beforeId) : -1;
        const to = before >= 0 ? before : parsed.direction === "up" ? Math.max(0, from - 1) : parsed.direction === "down" ? Math.min(list.length, from + 1) : from;
        list.splice(to, 0, { ...item, ...(parsed.status ? { status: parsed.status, completed: parsed.status === "done" } : {}), ...("folderId" in parsed ? { folderId: parsed.folderId } : {}) });
        state.todos = list;
      }
    }
    // Every task write answers with the whole list, as the server does: a bare { ok } would empty the board.
    if (pathname.startsWith("/api/todos") && method !== "GET" && !pathname.startsWith("/api/todos/raw")) return route("GET", new URL("/api/todos", location.origin));
    const text = session ? textFrom(body) : "";
    if (session && text) {
      const id = decodeURIComponent(session[1]);
      state.conversations[id] = [...(state.conversations[id] || []), { direction: "in", kind: "founder", text, at: now() }];
      const push = (message) => { state.conversations[id] = [...state.conversations[id], { ...message, text: localized(message.text), at: now() }]; };
      setTimeout(() => push({ direction: "out", kind: "reply", text: "Bien reçu. Je m'en occupe et je reviens vers toi avec le résultat." }), 1600);
      // Showcase "deliver" scene: the request ends with a delivered, tested result, through a quota switch.
      if (demoScene()?.name === "deliver") {
        if (statusOf[id]) { setStatus(id, "working", "Travaille"); setTimeout(() => setStatus(id, "available", "Disponible"), 5200); }
        setTimeout(() => push({ direction: "in", kind: "incident", from: "Noyau", text: "Quota Claude atteint sur le compte « Perso ». Noyau a basculé l'agent sur le compte « Équipe », sans relancer la conversation." }), 3200);
        setTimeout(() => push({ direction: "out", kind: "reply", text: "Fait. Le reçu PDF part par e-mail après chaque paiement.\n\n- `src/receipts/pdf.ts` : nouveau\n- `src/checkout/confirm.ts` : envoi du reçu\n- `tests/receipts.test.ts` : 9 tests\n\nTests : 57 réussis, 0 échec." }), 5000);
      }
    }
    return { ok: true };
  };
  // Raw responses (event streams, images) the JSON router cannot carry.
  route.response = (method, pathname, url = pathname) => browserDemo.response(method, pathname) || playbooksDemo.response(method, url);
  return route;
}

function demoProjectChat(at) {
  const iso = (minutesAgo) => new Date(at - minutesAgo * 60_000).toISOString();
  return [
    { id: "demo-chat-1", role: "user", text: localized("Où en est la refonte du tableau de bord ?"), at: iso(9) },
    { id: "demo-chat-2", role: "assistant", text: localized("Les graphiques sont finis et testés. Il reste l'export CSV, prévu pour demain."), at: iso(8) },
  ];
}

// Setup wizard in the demo: Claude ready, Codex to connect (simulated sign-in), Antigravity to install, no phone seen.
function demoSetupStatus(state, accounts) {
  const status = {
    setup: { completed: true, remote: "wireguard" },
    modules: { projects: true, todos: true, budget: false },
    agents: [
      { id: "claude", label: "Claude Code", installed: true, version: "2.4.1", signedIn: true, install: "npm install -g @anthropic-ai/claude-code", login: "claude", docs: "https://docs.anthropic.com/claude-code" },
      { id: "codex", label: "Codex", installed: true, version: "0.98.0", signedIn: true, install: "npm install -g @openai/codex", login: "codex login", docs: "https://github.com/openai/codex" },
      { id: "antigravity", label: "Antigravity", installed: false, version: "", signedIn: false, install: "", login: "antigravity login", docs: "https://antigravity.google" },
    ],
    remote: { wireguard: { installed: true, interfaceUp: false }, tailscale: { installed: false, connected: false }, cloudflare: { installed: false, running: false } },
    system: { label: "Ubuntu 26.04", node: "22.14.0", nodeOk: true, tmux: true, service: { installed: true, active: true }, commands: { oneLiner: "curl -fsSL https://noyau.local/install.sh | sh" } },
    lan: ["192.168.1.42"], port: 4300, securePort: 4443, phoneSeenAt: state.phoneSeenAt || null,
  };
  if (accounts?.signedIn) for (const agent of status.agents) agent.signedIn = accounts.signedIn(agent.id);
  return status;
}


// Multichat opens on two agents beside a note and the calendar, unless the visitor already arranged it.
export const DEMO_MULTICHAT = { layout: "2x2", slots: [{ kind: "agent", id: "demo-atlas-checkout" }, { kind: "notes", noteId: "demo-note-1" }, { kind: "agent", id: "demo-orbit-billing" }, { kind: "calendar" }] };
function seedMultichat(profileId) {
  try {
    const key = profileCacheKeyFor(profileId, "multichat");
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(DEMO_MULTICHAT));
  } catch { /* private mode */ }
}

export function installDemoMode() {
  if (typeof window === "undefined" || !demoRequested()) return false;
  const data = demoEmpty() ? emptyDemoData(demoData()) : demoHeavy() ? heavyDemoData(demoData()) : demoData();
  data.profile.theme = demoTheme();
  document.documentElement.dataset.theme = data.profile.theme;
  const route = createDemoRouter(data);
  seedMultichat(data.profile?.id);
  // Homepage showcase renderer: starts the team scene (exchanges, then tasks moving on the board).
  window.noyauDemoScene = (name) => setDemoScene(name);
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const { pathname, origin } = new URL(url, location.href);
    if (STATIC_DEMO && origin === location.origin && pathname.endsWith("/version.json")) return json({}, 404);
    if (origin !== location.origin || !pathname.startsWith("/api/")) return realFetch(input, init);
    const method = String(init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
    // noyau:demo-latency (ms) slows responses down to audit loading states.
    let latency = 40;
    try { latency = Number(localStorage.getItem("noyau:demo-latency")) || 40; } catch {}
    await new Promise((resolve) => setTimeout(resolve, latency));
    try { return demoFileResponse(method, pathname) || route.response(method, pathname, url) || json(route(method, url, init.body)); }
    catch (error) { return json({ error: error.message, ...messageKeyOf(error.message), ...(error.body?.fields ? { fields: error.body.fields } : {}) }, error.status || 500); }
  };
  // Server streams and terminals: silent in the demo.
  window.EventSource = class { constructor() { this.readyState = 2; } close() {} addEventListener() {} removeEventListener() {} };
  // /ws/* sockets: open and silent, so screenshots do not show "Disconnected".
  const RealSocket = window.WebSocket;
  window.WebSocket = class extends EventTarget {
    constructor(url) {
      const pathname = new URL(url, location.href).pathname;
      if (!pathname.startsWith("/ws/")) return new RealSocket(url);
      super();
      this.sessionId = decodeURIComponent(pathname.match(/^\/ws\/terminal\/([^/?]+)/)?.[1] || "");
      this.readyState = 0;
      setTimeout(() => {
        this.readyState = 1; this.onopen?.(new Event("open")); this.dispatchEvent(new Event("open"));
        if (!this.sessionId) return;
        const session = route("GET", "/api/sessions")?.sessions?.find((item) => item.id === this.sessionId);
        if (!session || session.assistant === "shell") return;
        const event = new MessageEvent("message", { data: JSON.stringify({ type: "output", data: terminalScreen(session) }) });
        this.onmessage?.(event); this.dispatchEvent(event);
      }, 30);
    }
    // Acknowledge each input like the server does, so nothing stays "waiting to be sent"; a submitted line goes into the conversation.
    send(raw) {
      let message = null;
      try { message = JSON.parse(raw); } catch { return; }
      if (message?.type === "submit" && this.sessionId && typeof message.data === "string" && message.data.trim()) route("POST", `/api/sessions/${encodeURIComponent(this.sessionId)}/input`, JSON.stringify({ text: message.data.trim() }));
      if (!message?.client || !message.seq) return;
      setTimeout(() => { const event = new MessageEvent("message", { data: JSON.stringify({ type: "ack", client: message.client, seq: message.seq }) }); this.onmessage?.(event); this.dispatchEvent(event); }, 60);
    }
    close() { this.readyState = 3; }
  };
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  document.documentElement.dataset.demo = "true";
  if (STATIC_DEMO) installStaticDemo();
  // ?tour=1 starts the guided tour once the app is shown (landing link, video recording).
  if (new URLSearchParams(location.search).get("tour") === "1") {
    const launch = () => setTimeout(() => { startDemoTour(); document.querySelector(".demo-banner .tour")?.remove(); }, 900);
    if (document.readyState === "complete") launch(); else window.addEventListener("load", launch, { once: true });
  }
  return true;
}

const tourSeen = () => { try { return sessionStorage.getItem("noyau:demo-tour-seen") === "1" || new URLSearchParams(location.search).get("tour") === "1"; } catch { return false; } };

// Public demo: no service worker (nothing to cache offline) and a banner saying what you are looking at.
function installStaticDemo() {
  if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.reject(new Error("static demo"));
  const COPY = {
    en: { label: "Demo", tour: "Take the tour", install: "Install Noyau", close: "Hide", open: "Demo options" },
    fr: { label: "Démo", tour: "Visite guidée", install: "Installer Noyau", close: "Masquer", open: "Options de la démo" },
    es: { label: "Demo", tour: "Visita guiada", install: "Instalar Noyau", close: "Ocultar", open: "Opciones de la demo" },
    de: { label: "Demo", tour: "Rundgang", install: "Noyau installieren", close: "Ausblenden", open: "Demo-Optionen" },
  };
  const copy = COPY[LANGUAGE] || COPY.en;
  // One small pill, never a stack of bars: on desktop it folds into an edge tab after a few seconds or the first tap elsewhere; phones start folded.
  const CSS = ".demo-banner{position:fixed;right:16px;bottom:calc(env(safe-area-inset-bottom) + 16px);z-index:2147483000;display:flex;align-items:center;gap:6px;max-width:calc(100vw - 24px);padding:5px 5px 5px 14px;border-radius:999px;background:rgba(14,18,16,.94);color:#e8ede9;border:1px solid rgba(184,255,94,.35);box-shadow:0 8px 30px rgba(0,0,0,.35);font:500 13px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;transition:transform .25s ease,opacity .25s ease}"
    + ".demo-banner b{color:#b8ff5e;white-space:nowrap;margin-right:4px}"
    + ".demo-banner a,.demo-banner button.tour{flex:none;white-space:nowrap;min-height:32px;display:inline-flex;align-items:center;padding:0 12px;border-radius:999px;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}"
    + ".demo-banner a{color:#0a0d0c;background:#b8ff5e}.demo-banner button.tour{background:transparent;color:#e8ede9;border:1px solid rgba(232,237,233,.3)}"
    + ".demo-banner button.close{flex:none;display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:999px;background:none;color:inherit;opacity:.7;font:inherit;font-size:18px;line-height:1;cursor:pointer;padding:0}.demo-banner button.close:hover{opacity:1;background:rgba(255,255,255,.08)}"
    + ".demo-tab{position:fixed;right:0;top:50%;z-index:2147483000;transform:translateY(-50%);writing-mode:vertical-rl;min-width:28px;padding:12px 6px;border:1px solid rgba(184,255,94,.35);border-right:0;border-radius:10px 0 0 10px;background:rgba(14,18,16,.9);color:#b8ff5e;font:600 11px/1 -apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}"
    + "html[data-demo-tour] .demo-banner,html[data-demo-tour] .demo-tab{display:none}"
    + "@keyframes demo-tab-pulse{0%{box-shadow:0 0 0 0 rgba(184,255,94,.55)}100%{box-shadow:0 0 0 12px rgba(184,255,94,0)}}.demo-tab.pulse{animation:demo-tab-pulse 1.4s ease-out 1}@media (prefers-reduced-motion:reduce){.demo-tab.pulse{animation:none}}"
    // Phone: the pill opens beside the edge tab, mid-height, never over the header or greeting.
    + "@media (max-width:720px){.demo-tab{min-width:36px}.demo-banner{right:44px;left:auto;top:50%;bottom:auto;transform:translateY(-50%);max-width:calc(100vw - 56px);font-size:12px;padding-left:12px}.demo-banner a,.demo-banner button.tour{min-height:36px;padding:0 10px}.demo-banner button.close{width:36px;height:36px;min-height:36px}}";
  const mount = () => {
    if (document.querySelector(".demo-banner, .demo-tab")) return;
    const style = document.createElement("style");
    style.textContent = CSS;
    const banner = document.createElement("aside");
    banner.className = "demo-banner";
    banner.setAttribute("role", "note");
    banner.setAttribute("aria-label", copy.label);
    banner.innerHTML = `<b></b><button type="button" class="tour"></button><a></a><button type="button" class="close"></button>`;
    const [label, tourLink, installLink, close] = banner.children;
    label.textContent = copy.label;
    const tab = document.createElement("button");
    tab.type = "button"; tab.className = "demo-tab"; tab.textContent = copy.label; tab.setAttribute("aria-label", copy.open);
    // Phone: the tab stays as the pill's anchor and toggles it; desktop swaps pill and tab.
    const phone = () => window.matchMedia("(max-width: 720px)").matches;
    const fold = () => { if (!banner.isConnected) return; banner.remove(); if (!tab.isConnected) document.body.append(tab); document.removeEventListener("pointerdown", outside, true); };
    const outside = (event) => { if (!banner.contains(event.target) && !tab.contains(event.target)) fold(); };
    const unfold = () => { tab.classList.remove("pulse"); if (!phone()) tab.remove(); document.body.append(banner); setTimeout(() => document.addEventListener("pointerdown", outside, true), 0); };
    tab.addEventListener("click", () => (banner.isConnected ? fold() : unfold()));
    close.textContent = "×"; close.setAttribute("aria-label", copy.close); close.addEventListener("click", fold);
    // Tour already started (automatically via ?tour=1 or by hand): do not offer it again, it has its Replay button.
    if (tourSeen()) tourLink.remove();
    else { tourLink.textContent = copy.tour; tourLink.addEventListener("click", () => { startDemoTour(); tourLink.remove(); fold(); }); }
    installLink.textContent = copy.install; installLink.href = LANGUAGE && LANGUAGE !== "en" ? `/${LANGUAGE}/` : "/";
    document.head.append(style);
    // Phone: start folded as the edge tab with one pulse; the pill only opens on a tap.
    if (phone()) { tab.classList.add("pulse"); document.body.append(tab); return; }
    document.body.append(banner);
    setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);
    setTimeout(fold, 8000);
  };
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount, { once: true });
}
