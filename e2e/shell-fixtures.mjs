// SPDX-License-Identifier: AGPL-3.0-only
// Données factices partagées par les tests de la coquille (barre latérale, palette, téléphone).
const minutesAgo = (n) => new Date(Date.now() - n * 60000).toISOString();

export const profile = { id: "owner", name: "Alex", theme: "noyau", primary: true, hasPassword: true };
export const projects = [
  { id: "project-noyau-abcdef", name: "Noyau", rootPath: "/p/noyau", canEdit: true },
  { id: "project-atlas-abcdef", name: "Atlas", rootPath: "/p/atlas", canEdit: true },
  { id: "project-orbit-abcdef", name: "Orbit", rootPath: "/p/orbit", canEdit: true },
];
const agent = (id, name, project, state, label, activity, extra = {}) => ({ id, name, assistant: extra.assistant || "claude", projectId: project?.id || null, project: project ? { name: project.name } : null, managed: true, canEdit: true, agentStatus: { state, label }, activityAt: minutesAgo(activity), createdAt: minutesAgo(activity + 600), ...extra });
export const sessions = [
  agent("noyau-claude-design", "Parité·design", projects[0], "working", "Travaille", 1),
  agent("noyau-codex-conv", "Parité·conversations", projects[0], "waiting", "Attend ta réponse", 4, { assistant: "codex" }),
  agent("noyau-claude-agents", "Parité·agents", projects[0], "available", "Disponible", 35, { favorite: true }),
  agent("noyau-claude-seo", "SEO backlinks", projects[1], "limited", "Limite atteinte", 90),
  agent("noyau-codex-api", "API votes", projects[1], "available", "Disponible", 300, { assistant: "codex" }),
  agent("noyau-claude-brief", "Brief client", projects[2], "working", "Travaille", 12),
  agent("noyau-term-1", "Terminal", null, "available", "Disponible", 2000, { assistant: "terminal" }),
];
export const inbox = [{ sessionId: "noyau-codex-conv", kind: "prompt", text: "Valider le plan de migration ?", at: minutesAgo(4) }];

export async function mockApi(page, overrides = {}) {
  const data = { profile, projects, sessions, inbox, ...overrides };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {}; let status = 200;
    if (path === "/api/auth/session") body = { authenticated: true, profile: data.profile };
    else if (path === "/api/profiles") body = { profiles: [data.profile], activeProfileId: data.profile.id };
    else if (path === "/api/sessions") body = { sessions: data.sessions, quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: data.projects };
    else if (path === "/api/inbox") body = { items: data.inbox };
    else if (path === "/api/modules") body = { modules: [], proposals: [] };
    else if (path === "/api/todos") body = { todos: [], folders: [], columns: [] };
    else if (path === "/api/config") body = { setupCompleted: true };
    else if (path === "/api/system/power") body = { sleeping: false };
    else if (path === "/api/system/resources") { status = 503; body = { error: "Indisponible" }; }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}
