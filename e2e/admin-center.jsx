// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import AdminCenter from "../apps/web/src/admin-center.jsx";
import { OidcSsoPanel } from "../apps/web/src/admin/oidc-sso-panel.jsx";
import AppearanceSettings from "../apps/web/src/appearance-settings.jsx";
import { applyAppearance } from "../apps/web/src/appearance.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/theme-castle.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/appearance.css";
import "../apps/web/src/design/settings.css";

// Mock data: Alex (primary), Sam, Lou disabled; Kim is invited during the test.
const day = 86_400_000;
const now = Date.now();
const usage = (projects, agents, mb) => ({ projects, agents, disk: { total: mb * 1048576, profile: mb * 262144, files: mb * 786432, todo: 2048 } });
let users = [
  { id: "alex", name: "Alex", role: "admin", primary: true, disabled: false, hasPassword: true, createdAt: now - 90 * day, appearance: { accent: null }, invitation: null, activity: { lastSeenAt: now - 60_000, lastLoginAt: now - day, logins: 41 }, usage: usage(6, 9, 2300) },
  { id: "sam", name: "Sam", role: "admin", primary: false, disabled: false, hasPassword: true, createdAt: now - 40 * day, appearance: { accent: "#60a5fa" }, invitation: null, activity: { lastSeenAt: now - 3 * 3600_000, lastLoginAt: now - 2 * day, logins: 12 }, usage: usage(2, 3, 410) },
  { id: "lou", name: "Lou", role: "user", grants: { agents: true, fullAccess: true, terminal: false, agentTools: true, vault: false, chrome: false }, primary: false, disabled: true, hasPassword: true, createdAt: now - 20 * day, appearance: { accent: "#f472b6" }, invitation: null, activity: { lastSeenAt: now - 9 * day }, usage: usage(1, 1, 55) },
  { id: "orbit", name: "Orbit", email: "orbit@exemple.test", role: "user", grants: { agents: false, fullAccess: false, terminal: false, agentTools: false, vault: false, chrome: false }, primary: false, disabled: false, pending: true, hasPassword: true, createdAt: now - 3600_000, appearance: {}, invitation: null, activity: { lastSeenAt: null }, usage: usage(0, 0, 0) },
];
users = users.map((user) => ({ email: null, limits: { engines: null, maxAgents: null }, sessions: user.id === "alex" ? 2 : user.id === "sam" ? 1 : 0, ...user }));
let sessions = [
  { id: "s-alex-1", profileId: "alex", name: "Alex", device: "Firefox · Linux", address: "192.168.1.x", lastSeenAt: now - 60_000, remember: true, current: true },
  { id: "s-alex-2", profileId: "alex", name: "Alex", device: "Safari · iOS", address: "192.168.1.x", lastSeenAt: now - 2 * 3600_000, remember: true, current: false },
  { id: "s-sam-1", profileId: "sam", name: "Sam", device: "Chrome · Android", address: "10.0.0.x", lastSeenAt: now - 3 * 3600_000, remember: false, current: false },
];
// ?sandbox=0 : server without bwrap; opening execution to a member requires confirmUnsandboxed, like on the server.
const sandboxParam = new URLSearchParams(location.search).get("sandbox");
const noSandbox = sandboxParam === "0";
let settings = { picker: false, signup: "approval", sandbox: sandboxParam === "1", memberAccess: "subscription", memberAccessOverrides: {}, apiKey: { configured: false, hint: null }, shareSubscriptions: true };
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

const exposes = (user) => user.role === "user" && !user.disabled && !user.pending && Boolean(user.grants?.agents || user.grants?.terminal);
let shares = [
  { kind: "project", key: "project-atlas", ownerId: "alex", label: "Atlas", mode: "users", users: [{ id: "sam", access: "write" }, { id: "lou", access: "read" }] },
  { kind: "files-folder", key: "files:project-orbit/Maquettes", ownerId: "alex", label: "Orbit / Maquettes", mode: "everyone", users: [{ id: "*", access: "read" }], excluded: ["lou"] },
  { kind: "note", key: "note-1", ownerId: "lou", label: "Idées de voyage", mode: "users", users: [{ id: "alex", access: "read" }] },
  { kind: "notebook", key: "nb-1", ownerId: "alex", label: "Recettes", mode: "everyone", users: [{ id: "*", access: "write" }] },
  { kind: "todo-folder", key: "todo:sam/f1", ownerId: "sam", label: "Courses", mode: "users", users: [{ id: "alex", access: "write" }] },
];
// ?sso=1: the SSO panel alone, with two sign-ins whose address the provider does not confirm.
const sso = new URLSearchParams(location.search).has("sso");
let linkRequests = [
  { id: "r-sam", sub: "AAAAAAAAAAAAAAAAAAAAAIkzqFVrSaSaFHy782bbtaQ", email: "sam.with.a.rather.long.address@studio-atlas.example.com", name: "Sam Example", requestedAt: now - 3600_000, profile: { id: "sam", name: "Sam" } },
  { id: "r-lou", sub: "b7f0", email: "lou@example.com", name: "", requestedAt: now - day, profile: { id: "lou", name: "Lou" } },
];
let audit = [
  { at: now - 2 * day, actorId: "alex", action: "user.disable", targetId: "lou" },
  { at: now - 9 * day, actorId: "alex", action: "user.role", targetId: "sam", details: { from: "user", to: "admin" } },
  { at: now - 30 * day, actorId: "sam", action: "user.invite-accept", targetId: "sam" },
];
window.apiCalls = [];
const log = (action, targetId, details) => { audit = [{ at: Date.now(), actorId: "alex", action, targetId, details }, ...audit]; };
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  const match = url.match(/^\/api\/admin\/users\/([^/]+)(\/[\w-]+)?$/);
  if (url === "/api/admin/users" && method === "GET") return { users };
  if (url === "/api/admin/users" && method === "POST") {
    const user = { id: body.name.toLowerCase(), name: body.name, role: body.role, primary: false, disabled: false, hasPassword: Boolean(body.password), createdAt: Date.now(), appearance: {}, invitation: body.password ? null : { expiresAt: Date.now() + 7 * day }, activity: { lastSeenAt: null }, usage: usage(0, 0, 0) };
    users = [...users, user]; log("user.create", user.id, { name: user.name });
    return { user, invitation: body.password ? null : { code: "inv-" + "a".repeat(20), expiresAt: Date.now() + 7 * day } };
  }
  if (match && !match[2] && method === "PATCH") {
    const before = users.find((user) => user.id === match[1]);
    const after = { ...before, ...body, grants: { ...before.grants, ...body.grants } };
    if (noSandbox && !body.confirmUnsandboxed && exposes(after) && !exposes(before)) throw Object.assign(new Error("Bac à sable absent (bwrap)."), { status: 409, body: { code: "sandbox-missing" } });
    const { confirmUnsandboxed: _confirmed, ...changes } = body;
    users = users.map((user) => (user.id === match[1] ? { ...user, ...changes, ...(body.grants ? { grants: { ...user.grants, ...body.grants } } : {}) } : user));
    if (body.grants) log("user.grants", match[1]);
    if ("disabled" in body) log(body.disabled ? "user.disable" : "user.enable", match[1]);
    if ("role" in body) log("user.role", match[1], { to: body.role });
    return { user: users.find((user) => user.id === match[1]) };
  }
  if (match && !match[2] && method === "DELETE") { users = users.filter((user) => user.id !== match[1]); log("user.remove", match[1], { name: match[1] }); return { ok: true }; }
  if (match?.[2] === "/invitation" && method === "POST") { log("user.invite", match[1]); return { invitation: { code: "inv-" + "b".repeat(20), expiresAt: Date.now() + 7 * day } }; }
  if (match?.[2] === "/approve") { users = users.map((user) => (user.id === match[1] ? { ...user, pending: false } : user)); log("user.approve", match[1]); return { ok: true }; }
  if (match?.[2] === "/reset-link") { users = users.map((user) => (user.id === match[1] ? { ...user, invitation: { kind: "reset", expiresAt: Date.now() + day } } : user)); log("user.reset-link", match[1]); return { invitation: { kind: "reset", code: "inv-" + "c".repeat(20), expiresAt: Date.now() + day } }; }
  if (match?.[2] === "/sign-out") { const count = sessions.filter((session) => session.profileId === match[1]).length; sessions = sessions.filter((session) => session.profileId !== match[1]); users = users.map((user) => (user.id === match[1] ? { ...user, sessions: 0 } : user)); log("user.sign-out", match[1], { sessions: count }); return { ok: true, count }; }
  if (url === "/api/admin/sessions") return { sessions };
  if (url.startsWith("/api/admin/sessions/") && method === "DELETE") { const id = decodeURIComponent(url.split("/").pop()); const gone = sessions.find((session) => session.id === id); sessions = sessions.filter((session) => session.id !== id); log("session.revoke", gone?.profileId, { device: gone?.device }); return { ok: true }; }
  if (url === "/api/admin/settings" && method === "GET") return settings;
  if (url === "/api/admin/settings" && method === "PUT") { settings = applySettings(settings, body); log("instance.auth-settings", null, settings); return settings; }
  if (url === "/api/admin/oidc") return { enabled: true, providerName: "Entra ID", issuer: "https://login.example.com/tenant/v2.0", clientId: "noyau", hasClientSecret: true, provisioning: "existing", allowedDomains: [] };
  if (url.startsWith("/api/admin/oidc/link-requests")) {
    const [, id, verb] = /link-requests\/([^/]+)\/(link|dismiss)$/.exec(url) || [];
    if (verb) linkRequests = linkRequests.filter((request) => request.id !== id);
    return { requests: linkRequests };
  }
  if (url === "/api/admin/shares" && method === "GET") return { shares };
  if (url === "/api/admin/shares" && method === "DELETE") {
    shares = shares.map((share) => (share.key === body.key ? { ...share, users: share.users.filter((user) => user.id !== body.userId) } : share)).filter((share) => share.users.length);
    log("share.revoke", body.userId); return { ok: true };
  }
  if (url.startsWith("/api/admin/audit")) return { entries: audit };
  if (url.startsWith("/api/profiles/")) return { profile: { theme: body.theme, appearance: body.appearance } };
  return {};
}
const theme = new URLSearchParams(location.search).get("theme") || "noyau";
try { localStorage.setItem("noyau:theme", theme); } catch {}
applyAppearance(theme, {});
const profile = { id: "alex", name: "Alex", theme, appearance: {} };
const accounts = [profile, { id: "sam", name: "Sam", theme: "light", appearance: { mode: "theme", accent: "#60a5fa", density: "spacious", font: "serif" } }, { id: "kim", name: "Kim", theme: "noyau", disabled: true, appearance: {} }];
const themes = [{ id: "noyau", label: "Thème Noyau" }, { id: "light", label: "Thème clair" }, { id: "moving-castle", label: "Château" }];
createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 24, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}>
  <div className="ny-settings-body">
    <section className="ny-settings-section" id="reglages-apparence"><header className="ny-settings-section-head"><h2>Apparence</h2></header><div className="panel settings-list"><AppearanceSettings profile={profile} profiles={accounts} themes={themes} api={api} /></div></section>
    <section className="ny-settings-section bare" id="reglages-administration" style={{ marginTop: 32 }}><header className="ny-settings-section-head"><h2>Administration</h2><p>Comptes, rôles, invitations, partages et journal.</p></header>{sso ? <div className="nyadm"><OidcSsoPanel api={api} /></div> : <AdminCenter api={api} profileId="alex" />}</section>
  </div>
</div>);
