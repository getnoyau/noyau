// SPDX-License-Identifier: AGPL-3.0-only
// "@noyau" PR review setting in demo mode: the Atlas project uses a connected GitHub account owned by the demo profile.
const ENGINES = [{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }];

export function createPrReviewDemo() {
  const byProject = new Map();
  const view = (id, project) => {
    if (project?.gitRemote?.provider !== "github") return { eligible: false, reason: "Connect this project to a GitHub repository first." };
    const current = byProject.get(id) || { settings: { enabled: false, engine: null, model: null }, secret: null };
    return { eligible: true, repo: project.gitRemote.repo, settings: current.settings, engines: ENGINES, webhook: { path: "/api/webhooks/github", secret: current.secret, events: ["issue_comment"] } };
  };
  return function route(state, method, url, body = {}) {
    const match = new URL(url, "http://demo.local").pathname.match(/^\/api\/projects\/([^/]+)\/pr-review(\/secret)?$/);
    if (!match) return undefined;
    const id = decodeURIComponent(match[1]);
    const project = state.projects.find((item) => item.id === id);
    const current = byProject.get(id) || { settings: { enabled: false, engine: null, model: null }, secret: null };
    if (method === "PUT") {
      const settings = { ...current.settings, ...("enabled" in body ? { enabled: body.enabled === true } : {}), ...("engine" in body ? { engine: body.engine || null } : {}) };
      byProject.set(id, { settings, secret: current.secret || (settings.enabled ? "demo-secret-3f9a1c7e5b2d4f60a8c1e9b7" : null) });
    } else if (method === "POST" && match[2]) byProject.set(id, { ...current, secret: "demo-secret-new-8b1d2e4c6a9f0b3d5e7a1c2f" });
    return view(id, project);
  };
}
