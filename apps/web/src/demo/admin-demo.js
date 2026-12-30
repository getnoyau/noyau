// SPDX-License-Identifier: AGPL-3.0-only
// Administration demo: a small family install (Alex, Sam, Lou suspended, Orbit to approve).
import { localized } from "./demo-english.js";
import { APP_VERSION } from "../app-version.js";
const RUNNING_VERSION = APP_VERSION || "1.0.0";
const DAY = 86_400_000;
const HOUR = 3_600_000;

const usage = (projects, agents, mb) => ({ projects, agents, disk: { total: mb * 1048576, profile: mb * 262144, files: mb * 786432, todo: 2048 } });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';

function createAdminState(now) {
  const t = now();
  const users = [
    { id: "demo", name: "Alex", role: "admin", primary: true, disabled: false, hasPassword: true, createdAt: t - 90 * DAY, appearance: { accent: null }, invitation: null, activity: { lastSeenAt: t - 60_000, lastLoginAt: t - DAY, logins: 41 }, usage: usage(6, 9, 2300), sessions: 2 },
    { id: "sam", name: "Sam", role: "admin", primary: false, disabled: false, hasPassword: true, createdAt: t - 40 * DAY, appearance: { accent: "#60a5fa" }, invitation: null, activity: { lastSeenAt: t - 3 * HOUR, lastLoginAt: t - 2 * DAY, logins: 12 }, usage: usage(2, 3, 410), sessions: 1 },
    { id: "lou", name: "Lou", role: "user", grants: { agents: true, fullAccess: true, terminal: false, agentTools: true, vault: false, chrome: false }, primary: false, disabled: true, hasPassword: true, createdAt: t - 20 * DAY, appearance: { accent: "#f472b6" }, invitation: null, activity: { lastSeenAt: t - 9 * DAY }, usage: usage(1, 1, 55), sessions: 0 },
    { id: "noa", name: "Noa", role: "user", grants: { agents: true, fullAccess: true, terminal: true, agentTools: false, vault: false, chrome: false }, primary: false, disabled: false, hasPassword: true, createdAt: t - 12 * DAY, appearance: { accent: "#facc15" }, invitation: null, activity: { lastSeenAt: t - 25 * 60_000, lastLoginAt: t - 25 * 60_000, logins: 9 }, usage: usage(2, 3, 180) },
    { id: "orbit", name: "Orbit", email: "orbit@exemple.test", role: "user", grants: { agents: false, fullAccess: false, terminal: false, agentTools: false, vault: false, chrome: false }, primary: false, disabled: false, pending: true, hasPassword: true, createdAt: t - HOUR, appearance: {}, invitation: null, activity: { lastSeenAt: null }, usage: usage(0, 0, 0), sessions: 0 },
  ].map((user) => ({ email: null, limits: { engines: null, maxAgents: null }, ...user }));
  return {
    users,
    sessions: [
      { id: "s-alex-1", profileId: "demo", name: "Alex", device: "Firefox · Linux", address: "192.168.1.x", lastSeenAt: t - 60_000, remember: true, current: true },
      { id: "s-alex-2", profileId: "demo", name: "Alex", device: "Safari · iOS", address: "192.168.1.x", lastSeenAt: t - 2 * HOUR, remember: true, current: false },
      { id: "s-sam-1", profileId: "sam", name: "Sam", device: "Chrome · Android", address: "10.0.0.x", lastSeenAt: t - 3 * HOUR, remember: false, current: false },
    ],
    settings: { picker: false, signup: "approval", sandbox: true, memberAccess: "subscription", memberAccessOverrides: {}, apiKey: { configured: true, hint: "7Qx2" }, shareSubscriptions: true },
    shares: [
      { kind: "project", key: "project-atlas", ownerId: "demo", label: "Atlas", mode: "users", users: [{ id: "sam", access: "write" }, { id: "lou", access: "read" }] },
      { kind: "notebook", key: "nb-1", ownerId: "demo", label: "Recettes", mode: "everyone", users: [{ id: "*", access: "write" }] },
      { kind: "todo-folder", key: "todo:sam/f1", ownerId: "sam", label: "Courses", mode: "users", users: [{ id: "demo", access: "write" }] },
      { kind: "note", key: "demo-note-atlas", ownerId: "demo", label: "Plan de lancement Atlas", mode: "users", users: [{ id: "noa", access: "write" }, { id: "sam", access: "read" }] },
      { kind: "notebook", key: "nb-noa-lisbonne", ownerId: "noa", label: "Voyage à Lisbonne", mode: "users", users: [{ id: "demo", access: "write" }] },
    ],
    audit: [
      { at: t - 2 * DAY, actorId: "demo", action: "user.disable", targetId: "lou" },
      { at: t - 9 * DAY, actorId: "demo", action: "user.role", targetId: "sam", details: { from: "user", to: "admin" } },
      { at: t - 30 * DAY, actorId: "sam", action: "user.invite-accept", targetId: "sam" },
    ],
    attempts: [
      { at: t - 4 * 60_000, outcome: "ok", address: "192.168.1.x", identifier: "Alex", method: "password", reason: null },
      { at: t - 40 * 60_000, outcome: "failed", address: "88.12.40.x", identifier: "admin", method: "password", reason: "invalid" },
      { at: t - 41 * 60_000, outcome: "failed", address: "88.12.40.x", identifier: "admin", method: "password", reason: "invalid" },
      { at: t - 42 * 60_000, outcome: "blocked", address: "88.12.40.x", identifier: "admin", method: "password", reason: "locked" },
      { at: t - 5 * HOUR, outcome: "failed", address: "192.168.1.x", identifier: "Lou", method: "password", reason: "disabled" },
      { at: t - 7 * HOUR, outcome: "ok", address: "10.0.0.x", identifier: "Sam", method: "password", reason: null },
    ],
    engines: [
      { id: "claude", label: "Claude Code", vendor: "Anthropic", enabled: true, detected: true },
      { id: "codex", label: "Codex", vendor: "OpenAI", enabled: true, detected: true },
      { id: "antigravity", label: "Antigravity", vendor: "Google", enabled: false, detected: true },
      { id: "opencode", label: "OpenCode", vendor: "", enabled: true, detected: false },
    ],
    modules: { instance: { projects: true, todos: true, notes: true }, roles: { projects: "members", todos: "members", notes: "admins" } },
    plugins: [
      { id: "noyau-budget", name: "Budget", module: "budget", enabled: false },
    ],
    startedAt: t - (3 * DAY + 4 * HOUR),
  };
}

// The e2e audit shows the memory warning through localStorage noyau:demo-memory = tight | critical.
const demoMemory = (level) => (["tight", "critical"].includes(level)
  ? { level, availableMb: level === "critical" ? 820 : 2110, totalMb: 15_700, swapUsedPercent: level === "critical" ? 91 : 64, consumers: [
    { name: "llama-server", agentName: null, memoryMb: 1740, swapMb: 0 },
    { name: "node", agentName: "Checkout", memoryMb: 1320, swapMb: 410 },
    { name: "claude", agentName: "Release notes", memoryMb: 640, swapMb: 220 },
  ] }
  : { level: "ok", availableMb: 9400, totalMb: 15_700, swapUsedPercent: 4, consumers: [] });

const exposureView = () => ({
  mode: "vpn",
  config: { port: 4242, httpsPort: 4243, host: "0.0.0.0", behindProxy: false, publicUrl: "", trustProxy: "loopback", tlsCert: "", tlsKey: "" },
  lockedByEnv: [], restartRequired: false, restartCommand: "noyau service restart",
  lan: ["192.168.1.20"],
  vpn: { addresses: [{ name: "tailscale0", address: "100.84.12.7" }], tailscale: { installed: true, running: true, ips: ["100.84.12.7"], serve: { url: null } }, wireguard: { installed: false } },
  tunnel: { installed: false, running: false },
  phone: { url: "https://100.84.12.7:4243", nativeProblem: null },
  commands: {
    tailscaleUp: "sudo tailscale up", tailscaleServe: "sudo tailscale serve --bg 4242",
    cloudflaredQuick: "cloudflared tunnel --url http://localhost:4242", cloudflaredNamed: ["cloudflared tunnel login", "cloudflared tunnel create noyau", "cloudflared tunnel route dns noyau noyau.example.com", "cloudflared tunnel run --url http://localhost:4242 noyau"],
    caddy: "noyau.example.com {\n  reverse_proxy localhost:4242\n}", nginx: "server {\n  server_name noyau.example.com;\n  location / { proxy_pass http://127.0.0.1:4242; }\n}",
    certbotNginx: "sudo certbot --nginx -d noyau.example.com", certbotStandalone: "sudo certbot certonly --standalone -d noyau.example.com",
    directCert: ["sudo certbot certonly --standalone -d noyau.example.com"],
  },
  security: [{ id: "scope", level: "ok", text: "Accessible seulement aux appareils de ton VPN.", fix: null }],
});

const plugin = (item) => ({ ...item, version: "1.0.0", description: localized("{0}, intégré à Noyau.").replace("{0}", item.name), author: { name: "Noyau" }, license: "AGPL-3.0-only", icon: svg, kind: "bundled", verified: true, featured: false, installed: true, availability: "members", compatible: true, noyau: ">=0.228.0", permissions: [] });

const registryEntry = (id, name, description, categories, permissions, contributes) => ({
  id, name, description, repository: `https://github.com/getnoyau/${id}`, categories, maintainers: ["getnoyau"], version: "2.0.0", license: "AGPL-3.0-only", noyau: ">=0.288.0",
  publishedAt: "2026-12-03T00:00:00Z", versions: [{ version: "2.0.0", publishedAt: "2026-12-03T00:00:00Z" }], signed: true, compatible: true, update: false,
  permissions: permissions.map(([permission, label, risk]) => ({ id: permission, label, risk })), contributes, icon: null,
});
const DEMO_REGISTRY = [
  registryEntry("noyau-budget", "Budget", "Monthly spending, savings, linked bank accounts, advice and a budget agent.", ["home"], [["notifications", "Send you notifications", "low"], ["storage:large", "Store up to 50 MB of data per account", "low"]], { views: 1, offline: 1 }),
  registryEntry("noyau-calendar", "Calendar", "Due tasks on a calendar, iCal subscriptions shared between accounts and .ics export.", ["productivity"], [["todos:read", "Read tasks", "low"], ["projects:read", "Read project list", "low"]], { views: 1, tools: 1, offline: 1 }),
  registryEntry("noyau-groceries", "Groceries", "Weekly menus, a household shopping list, imported recipes and dated store prices.", ["home"], [["notifications", "Send you notifications", "low"], ["ai:complete", "Send text to Noyau's AI model on behalf of the active account", "critical"]], { views: 1, schedules: 1, offline: 1 }),
];

// Mirrors the server: the key is never returned, only its last 4 characters.
const applySettings = (current, body) => {
  const next = { ...current, ...body };
  delete next.apiKey; delete next.memberAccessOverride;
  next.apiKey = typeof body.apiKey === "string" ? { configured: true, hint: body.apiKey.slice(-4) } : body.apiKey === null ? { configured: false, hint: null } : current.apiKey;
  if (body.memberAccessOverride) {
    const overrides = { ...current.memberAccessOverrides };
    if (body.memberAccessOverride.mode) overrides[body.memberAccessOverride.profileId] = body.memberAccessOverride.mode; else delete overrides[body.memberAccessOverride.profileId];
    next.memberAccessOverrides = overrides;
  }
  next.shareSubscriptions = next.memberAccess === "subscription";
  return next;
};

// Answers administration routes; undefined = unknown route, left to the rest of the demo.
export function adminDemo(state, method, url, body = {}, now = () => Date.now()) {
  const { pathname, searchParams } = new URL(url, "http://demo.local");
  const isAdminRoute = /^\/api\/(admin|engines|plugins|exposure|server-config|config\/modules|system\/storage|system\/agent-user|system\/agent-isolation|shares|shareable|health|backups)(\/|$)/.test(pathname);
  if (!isAdminRoute) return undefined;
  const admin = (state.admin ||= createAdminState(now));
  const log = (action, targetId, details) => { admin.audit.unshift({ at: now(), actorId: "demo", action, targetId, details }); };
  const user = pathname.match(/^\/api\/admin\/users\/([^/]+)(\/[\w-]+)?$/);

  if (pathname === "/api/admin/users" && method === "GET") return { users: admin.users };
  if (pathname === "/api/admin/users" && method === "POST") {
    const created = { id: String(body.name || "compte").toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: body.name, role: body.role || "user", primary: false, disabled: false, hasPassword: Boolean(body.password), createdAt: now(), appearance: {}, invitation: body.password ? null : { expiresAt: now() + 7 * DAY }, activity: { lastSeenAt: null }, usage: usage(0, 0, 0), sessions: 0, email: null, limits: { engines: null, maxAgents: null } };
    admin.users.push(created); log("user.create", created.id, { name: created.name });
    return { user: created, invitation: body.password ? null : { code: "inv-demo-invitation-0001", expiresAt: now() + 7 * DAY } };
  }
  if (user && !user[2] && method === "PATCH") {
    admin.users = admin.users.map((item) => (item.id === user[1] ? { ...item, ...body, ...(body.grants ? { grants: { ...item.grants, ...body.grants } } : {}) } : item));
    if ("disabled" in body) log(body.disabled ? "user.disable" : "user.enable", user[1]);
    if ("role" in body) log("user.role", user[1], { to: body.role });
    return { user: admin.users.find((item) => item.id === user[1]) };
  }
  if (user && !user[2] && method === "DELETE") { admin.users = admin.users.filter((item) => item.id !== user[1]); log("user.remove", user[1], { name: user[1] }); return { ok: true }; }
  if (user?.[2] === "/invitation") { log("user.invite", user[1]); return { invitation: { code: "inv-demo-invitation-0002", expiresAt: now() + 7 * DAY } }; }
  if (user?.[2] === "/approve") { admin.users = admin.users.map((item) => (item.id === user[1] ? { ...item, pending: false } : item)); log("user.approve", user[1]); return { ok: true }; }
  if (user?.[2] === "/reset-link") { log("user.reset-link", user[1]); return { invitation: { kind: "reset", code: "inv-demo-reset-0003", expiresAt: now() + DAY } }; }
  if (user?.[2] === "/sign-out") { const count = admin.sessions.filter((item) => item.profileId === user[1]).length; admin.sessions = admin.sessions.filter((item) => item.profileId !== user[1]); log("user.sign-out", user[1], { sessions: count }); return { ok: true, count }; }
  if (pathname === "/api/admin/sessions") return { sessions: admin.sessions };
  if (pathname.startsWith("/api/admin/sessions/") && method === "DELETE") { const id = decodeURIComponent(pathname.split("/").pop()); admin.sessions = admin.sessions.filter((item) => item.id !== id); log("session.revoke", null); return { ok: true }; }
  if (pathname === "/api/admin/settings") { if (method === "PUT") { admin.settings = applySettings(admin.settings, body); log("instance.auth-settings", null, admin.settings); } return admin.settings; }
  // Shares page: what others open to Alex, and what Alex opens to others.
  if (pathname === "/api/shares" || pathname === "/api/shares/leave") {
    if (method === "DELETE") admin.shares = admin.shares.map((share) => (share.key === body.key && share.ownerId === "demo" ? { ...share, users: share.users.filter((item) => item.id !== body.userId) } : share)).filter((share) => share.users.length);
    if (pathname === "/api/shares/leave") admin.shares = admin.shares.map((share) => (share.key === body.key ? { ...share, users: share.users.filter((item) => item.id !== "demo") } : share));
    const label = (text) => localized(text);
    const nameOf = (id) => admin.users.find((item) => item.id === id)?.name || id;
    const byMe = admin.shares.filter((share) => share.ownerId === "demo").map((share) => ({ ...share, label: label(share.label), users: share.users.map((item) => ({ ...item, name: item.id === "*" ? undefined : nameOf(item.id) })) }));
    const withMe = admin.shares.filter((share) => share.ownerId !== "demo").flatMap((share) => share.users.filter((item) => item.id === "demo").map((grant) => ({ kind: share.kind, key: share.key, label: label(share.label), access: grant.access, ownerId: share.ownerId, ownerName: nameOf(share.ownerId) })));
    return { withMe, byMe };
  }
  if (pathname === "/api/shareable") return { items: [] };
  if (pathname === "/api/admin/shares") { if (method === "DELETE") admin.shares = admin.shares.map((share) => (share.key === body.key ? { ...share, users: share.users.filter((item) => item.id !== body.userId) } : share)).filter((share) => share.users.length); return method === "GET" ? { shares: admin.shares } : { ok: true }; }
  if (pathname === "/api/admin/audit") return { entries: admin.audit };
  if (pathname === "/api/admin/login-attempts") {
    const since = now() - DAY;
    const recent = admin.attempts.filter((entry) => entry.at >= since);
    const count = (outcome) => recent.filter((entry) => entry.outcome === outcome).length;
    return { attempts: admin.attempts.slice(0, Number(searchParams.get("limit")) || 100), summary: { ok: count("ok"), failed: count("failed"), blocked: count("blocked"), addresses: new Set(recent.filter((entry) => entry.outcome !== "ok").map((entry) => entry.address)).size, since: admin.startedAt } };
  }
  if (pathname === "/api/system/agent-user") {
    const commands = { enableCommand: "sudo /home/alex/noyau/scripts/enable-agent-user.sh", disableCommand: "sudo /home/alex/noyau/scripts/enable-agent-user.sh --disable", configFile: "/etc/noyau/agent-user.json" };
    // The e2e audit also shows the enabled state (localStorage noyau:demo-agent-user = isolated).
    if (globalThis.localStorage?.getItem("noyau:demo-agent-user") === "isolated") return { ...commands, mode: "isolated", reason: "configured", active: true, runner: true, tmux: true, user: "noyau-agent", uid: 998, home: "/var/lib/noyau-agent", enabledAt: new Date(admin.startedAt).toISOString() };
    return { ...commands, mode: "off", reason: "not-configured", active: false };
  }
  if (pathname === "/api/system/agent-isolation") {
    if (method === "PUT") { admin.ownIsolation = body.enabled === true; log("instance.agent-isolation", null, { enabled: admin.ownIsolation }); }
    return { available: true, reason: null, enabled: admin.ownIsolation === true, ssh: { available: true, reason: null, hosts: ["github.com"] }, blockedProjects: [], projectChoices: [], isolatedAgents: 0 };
  }
  if (pathname === "/api/health") {
    const iso = (offset) => new Date(now() - offset).toISOString();
    return {
      uptimeSeconds: Math.round((now() - admin.startedAt) / 1000), startedAt: new Date(admin.startedAt).toISOString(), pid: 4242, node: "v22.11.0",
      eventLoopDelayMs: { p50: 10.2, p99: 38.4, max: 112.5, mean: 11.1 },
      memory: { rss: 312 * 1024 * 1024, heapUsed: 140 * 1024 * 1024, heapTotal: 180 * 1024 * 1024, external: 12 * 1024 * 1024 },
      machine: demoMemory(globalThis.localStorage?.getItem("noyau:demo-memory")),
      writes: { json: { inFlight: 0, failures: 0 }, stores: 0 },
      background: [
        { name: "todo-triage", label: "Tri des tâches", runs: 9, failures: 3, skipped: 4, lastOkAt: iso(5 * HOUR), lastFailureAt: iso(4 * 60_000), lastError: "Le moteur local ne répond pas.", nextAttemptAt: iso(-4 * 60_000) },
        { name: "memory-backup", label: "Sauvegarde des mémoires", runs: 3, failures: 0, skipped: 0, lastOkAt: iso(2 * HOUR), lastFailureAt: null, lastError: null, nextAttemptAt: null },
      ],
      clientErrors: { total: 0, recent: [] },
      lastCrash: null,
    };
  }
  if (pathname === "/api/admin/system") return { dataDir: "/home/alex/.local/share/noyau", startedAt: admin.startedAt, node: "v22.11.0", platform: "linux", hostname: "atelier" };
  if (pathname === "/api/admin/engines") return { engines: admin.engines };
  const engineToggle = pathname.match(/^\/api\/admin\/engines\/([^/]+)$/);
  if (engineToggle && method === "PUT") { admin.engines = admin.engines.map((engine) => (engine.id === engineToggle[1] ? { ...engine, enabled: Boolean(body.enabled) } : engine)); log("engine.toggle", engineToggle[1]); return { engines: admin.engines }; }
  if (pathname === "/api/engines") return { engines: [
    { engine: "claude", label: "Claude Code", installed: "2.4.1", latest: "2.4.3", available: true, checkable: true, updating: false, error: null, outdatedAgents: 1 },
    { engine: "codex", label: "Codex", installed: "0.98.0", latest: "0.98.0", available: false, checkable: true, updating: false, error: null, outdatedAgents: 0 },
    { engine: "antigravity", label: "Antigravity", installed: "1.12.0", latest: "1.12.0", available: false, checkable: true, updating: false, error: null, outdatedAgents: 0 },
  ] };
  if (pathname === "/api/config/modules") {
    if (method === "PUT") {
      Object.assign(admin.modules.instance, body.modules || {});
      for (const [id, audience] of Object.entries(body.roles || {})) admin.modules.roles[id] = audience;
    }
    const modules = { ...admin.modules.instance, ...Object.fromEntries(admin.plugins.map((item) => [item.module, item.enabled])) };
    return { modules, instance: admin.modules.instance, roles: Object.fromEntries(Object.entries(admin.modules.roles).filter(([, audience]) => audience === "admins")) };
  }
  if (pathname === "/api/plugins" && method === "GET") return { plugins: admin.plugins.map(plugin), problems: [] };
  // No third-party plugin pages run in the demo: nothing to contribute or request.
  if ((pathname === "/api/plugins/contributions" || pathname === "/api/plugins/catalog") && method === "GET") return { plugins: [] };
  // The catalog mirrors the real signed registry (getnoyau/noyau-plugins); installing stays off in the demo.
  if (pathname === "/api/plugins/registry" && method === "GET") return { plugins: DEMO_REGISTRY.map((entry) => ({ ...entry, installed: admin.plugins.some((item) => item.id === entry.id) ? "1.0.0" : null })) };
  if (pathname.startsWith("/api/plugins/install/")) throw Object.assign(new Error(localized("Installing plugins is turned off in the demo.")), { status: 403 });
  if (pathname === "/api/plugins/updates") {
    if (method === "PUT") admin.pluginsAutomatic = body.automatic === true;
    return { automatic: admin.pluginsAutomatic === true, checkedAt: new Date().toISOString(), error: null, updates: [] };
  }
  const pluginMatch = pathname.match(/^\/api\/plugins\/([^/]+)$/);
  if (pluginMatch && !admin.plugins.some((item) => item.id === pluginMatch[1])) throw Object.assign(new Error("Plugin not found."), { status: 404 });
  if (pluginMatch) { admin.plugins = admin.plugins.map((item) => (item.id === pluginMatch[1] ? { ...item, enabled: body.enabled ?? item.enabled } : item)); return { plugin: plugin(admin.plugins.find((item) => item.id === pluginMatch[1])) }; }
  if (pathname.startsWith("/api/admin/update")) return updateDemo(admin, method, pathname, body, now, log);
  if (pathname === "/api/exposure") return exposureView();
  if (pathname === "/api/exposure/check") return { ok: true, reachable: true, sameInstance: true, https: true };
  if (pathname === "/api/server-config") {
    const next = { port: 4242, httpsPort: 4243, host: "0.0.0.0", behindProxy: false, publicUrl: "", trustProxy: "loopback", exposure: "vpn", tlsCert: "", tlsKey: "" };
    return { running: next, saved: {}, next, lockedByEnv: [], restartRequired: false, restartCommand: "noyau service restart" };
  }
  if (pathname.startsWith("/api/backups")) return backupDemo(method, pathname, now);
  if (pathname.startsWith("/api/peers")) return { destinations: [], received: [], window: { open: false, request: null }, pairing: { state: "none" }, receiving: true, addresses: ["192.168.1.20:4383"], found: [] };
  if (pathname === "/api/system/storage") return {
    disk: { usedKb: 412 * 1048576, totalKb: 512 * 1048576, availableKb: 100 * 1048576 },
    scanning: false, scannedAt: now() - 20 * 60_000,
    folders: [
      { path: "/", kb: 412 * 1048576 },
      { path: "/home", kb: 190 * 1048576 },
      { path: "/var", kb: 64 * 1048576 },
      { path: "/home/alex", kb: 180 * 1048576 },
      { path: "/home/alex/code", kb: 96 * 1048576 },
      { path: "/home/alex/code/atlas", kb: 41 * 1048576 },
      { path: "/home/alex/code/atlas/node_modules", kb: 12 * 1048576 },
      { path: "/home/alex/.local/share/noyau", kb: 6 * 1048576 },
      { path: "/home/alex/.cache", kb: 22 * 1048576 },
    ],
    docker: [],
    unmounted: [],
  };
  return undefined;
}

// Administration > Update: an announced release, and a simulated update that advances one step every 700 ms.
const UPDATE_STEP_IDS = ["checks", "fetch", "verify", "backup", "prepare", "deps", "build", "switch", "restart", "health"];
// The demo announces the next minor version after the running one, to stay consistent with "This installation".
const [DEMO_MAJOR, DEMO_MINOR] = String(RUNNING_VERSION).split(".").map(Number);
const DEMO_NEXT = `${DEMO_MAJOR}.${DEMO_MINOR + 1}.0`;
const DEMO_RELEASE = {
  version: DEMO_NEXT, tag: `v${DEMO_NEXT}`, name: `Noyau ${DEMO_MAJOR}.${DEMO_MINOR + 1}`, url: `https://github.com/getnoyau/noyau/releases/tag/v${DEMO_NEXT}`, prerelease: false,
  notes: "## Nouveautés\n- Mise à jour en un clic depuis l'Administration.\n- Notes de version lisibles dans l'interface.\n\n## Corrections\n- Le terminal garde sa position après une reconnexion.",
};
function updateDemo(admin, method, pathname, body, now, log) {
  const update = (admin.update ||= { current: RUNNING_VERSION, enabled: true, channel: "stable", checkedAt: now() - 40 * 60_000, job: null });
  const status = () => {
    if (!update.job) return null;
    const elapsed = Math.floor((now() - update.job.startedAt) / 700);
    const steps = UPDATE_STEP_IDS.map((id, index) => ({ id, state: index < elapsed ? "done" : index === elapsed ? "running" : "pending", detail: id === "verify" && index < elapsed ? "commit" : "" }));
    const finished = elapsed >= UPDATE_STEP_IDS.length;
    if (finished && update.current !== DEMO_RELEASE.version) { update.current = DEMO_RELEASE.version; log("update.done", null, { from: update.job.from, to: DEMO_RELEASE.version }); }
    return { state: finished ? "done" : "running", from: update.job.from, to: DEMO_RELEASE.version, tag: DEMO_RELEASE.tag, steps, startedAt: new Date(update.job.startedAt).toISOString(), ...(finished ? { finishedAt: new Date(update.job.startedAt + UPDATE_STEP_IDS.length * 700).toISOString() } : {}) };
  };
  const view = () => {
    const latest = update.enabled ? { ...DEMO_RELEASE, publishedAt: new Date(now() - 2 * DAY).toISOString() } : null;
    return {
      current: update.current, checkedAt: update.enabled ? new Date(update.checkedAt).toISOString() : null, error: null, latest,
      available: Boolean(latest && latest.version !== update.current),
      settings: { enabled: update.enabled, channel: update.channel, lockedByEnv: false, repo: "getnoyau/noyau" },
      install: { kind: "git", inPlace: true, command: "noyau update", service: true },
      status: status(), confirm: { password: true, passkeys: 0 },
    };
  };
  if (pathname === "/api/admin/update" && method === "GET") return view();
  if (pathname === "/api/admin/update/check") { update.checkedAt = now(); return view(); }
  if (pathname === "/api/admin/update/settings") {
    if (typeof body.enabled === "boolean") update.enabled = body.enabled;
    if (body.channel === "stable" || body.channel === "beta") update.channel = body.channel;
    log("update.settings", null, { enabled: update.enabled, channel: update.channel });
    return view();
  }
  if (pathname === "/api/admin/update/status") return { status: status() };
  if (pathname === "/api/admin/update/apply") {
    if (!body.password) throw Object.assign(new Error("Confirmation refused: incorrect password or passkey."), { status: 401 });
    update.job = { startedAt: now(), from: update.current };
    log("update.start", null, { from: update.current, to: DEMO_RELEASE.version });
    return { status: status() };
  }
  return undefined;
}

function backupDemo(method, pathname, now) {
  const at = new Date(now() - 3 * 3_600_000).toISOString();
  if (pathname === "/api/backups/estimate") return { bytes: 640 * 1024 * 1024, files: 4210, repositories: 3, totals: {} };
  if (pathname === "/api/backups/snapshots") return [{ name: "demo", createdAt: at, status: "complete", files: 4210, bytes: 640 * 1024 * 1024 }];
  return {
    settings: { enabled: true, destination: "/mnt/nas/backups", encrypted: true, option: "everything", custom: {}, intervalHours: 24, retention: { allDays: 2, daily: 14, weekly: 8, monthly: 6 } },
    progress: null, available: true, sameDisk: false, lastRunAt: at, lastGoodAt: at, lastError: null, stale: false, pruneSuspended: false, drops: [],
    last: { status: "complete", files: 4210, bytes: 640 * 1024 * 1024, written: 12 * 1024 * 1024, failedItems: [], excludedItems: [] },
    outgoingPaused: null, setAside: [], pendingRestore: null, restoreReport: null,
    notCovered: ["ssh", "gitCredentials", "lfs", "keychain", "submodules", "ignoredFiles", "caches"],
  };
}
