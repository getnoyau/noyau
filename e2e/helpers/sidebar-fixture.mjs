// SPDX-License-Identifier: AGPL-3.0-only
// Desktop sidebar fixture: ~30 agents over 6 projects, every state, teams, shared, pinned, snoozed, settled.
const MIN = 60000;
const ago = (now, minutes) => new Date(now - minutes * MIN).toISOString();

export function sidebarFixture(now = Date.now(), { theme = "noyau" } = {}) {
  const profile = { id: "owner", name: "Alex", theme, primary: true, hasPassword: true, role: "admin" };
  const projects = [
    { id: "p-atlas", name: "Atlas", color: "violet" },
    { id: "p-orbit", name: "Orbit", color: "blue" },
    { id: "p-helix", name: "Helix", color: "emerald" },
    { id: "p-lumen", name: "Lumen", color: "amber" },
    { id: "p-nova", name: "Nova", color: "rose" },
    { id: "p-quartz", name: "Quartz", color: "cyan" },
  ].map((project) => ({ rootPath: `/code/${project.name.toLowerCase()}`, canEdit: true, ...project }));
  const byId = Object.fromEntries(projects.map((project) => [project.id, project]));
  const LABELS = { working: "Travaille", waiting: "Attend ta réponse", limited: "Limite atteinte", error: "Erreur", available: "Disponible" };
  let index = 0;
  const agent = (name, projectId, assistant, state, minutes, extra = {}) => ({
    id: `noyau-${assistant}-${String(index++).padStart(3, "0")}`, name, assistant, projectId, project: projectId ? { name: byId[projectId].name } : null,
    managed: true, canEdit: true, agentStatus: { state, label: LABELS[state] }, activityAt: ago(now, minutes), createdAt: ago(now, minutes + 600), ...extra,
  });
  const sessions = [
    agent("Paiement en un geste", "p-atlas", "claude", "working", 1, { favorite: true, threadRank: 0 }),
    agent("Tests de bout en bout", "p-atlas", "codex", "waiting", 3),
    agent("Accessibilité", "p-atlas", "gemini", "available", 48),
    agent("Critique·UX", "p-atlas", "claude", "available", 52),
    agent("Critique·Perf", "p-atlas", "claude", "available", 55),
    agent("Onboarding iOS", "p-atlas", "claude", "available", 400),
    agent("Facturation Stripe", "p-orbit", "claude", "working", 6),
    agent("Performance", "p-orbit", "codex", "limited", 140),
    agent("Tableau de bord admin", "p-orbit", "claude", "available", 95),
    agent("Export CSV", "p-orbit", "codex", "available", 1300),
    agent("Audit SEO", "p-orbit", "claude", "available", 1500, { settledAt: ago(now, 400) }),
    agent("Ingestion temps réel", "p-helix", "claude", "available", 22),
    agent("API publique v2", "p-helix", "codex", "working", 9),
    agent("Migration Postgres 17", "p-helix", "claude", "error", 35),
    agent("Docs OpenAPI", "p-helix", "gemini", "available", 2900),
    agent("Articles de lancement", "p-lumen", "claude", "available", 260, { favorite: true, threadRank: 1 }),
    agent("Newsletter de mars", "p-lumen", "gemini", "available", 30, { snoozedUntil: ago(now, -14 * 60), snoozedAt: ago(now, 30) }),
    agent("Landing page", "p-lumen", "claude", "working", 2),
    agent("Vidéo produit", "p-lumen", "codex", "available", 3000, { settledAt: ago(now, 2000) }),
    agent("Synchro hors ligne", "p-nova", "claude", "available", 180),
    agent("Widgets iOS", "p-nova", "codex", "waiting", 12),
    agent("Notifications push", "p-nova", "claude", "available", 700),
    agent("Revue de sécurité", "p-quartz", "claude", "available", 75, { shared: true }),
    agent("Plan de charge", "p-quartz", "codex", "available", 4000),
    agent("Rapport mensuel", "p-quartz", "claude", "working", 15, { canEdit: false, owner: { name: "Sam" } }),
    agent("Idée d'extension navigateur", null, "codex", "available", 70, { scratch: true }),
    agent("Script de sauvegarde", null, "claude", "available", 320),
    agent("Terminal", null, "shell", "available", 600),
  ];
  return { profile, projects, sessions };
}

// Route every /api call to the fixture; unknown endpoints answer an empty object.
export async function routeSidebarFixture(page, data = sidebarFixture()) {
  const { profile, projects, sessions } = data;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    let status = 200;
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions, quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects };
    else if (path === "/api/system/power") body = { sleeping: false };
    else if (path === "/api/system/resources") { status = 503; body = { error: "Indisponible" }; }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return data;
}
