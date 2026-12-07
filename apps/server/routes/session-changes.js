// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";
import { ChangesCache, discardChanges, inspectChanges, mergeChanges, openPullRequest, restoreDiscard, restoreRewind, rewindTo, undoState, withGitScope } from "../agent-changes.js";
import { repoState } from "../git-review.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";
import { describeRemoteAccess } from "../remote-access.js";
import { validSessionId } from "../tmux.js";

export function sessionChangeRoutes({ changesSession, hostOwnerRequest, memberGitRoots, projectRootOf, projectVisible, projects, refuseHostGitHub, sessionVisible, sessionWritable, store, tmux }) {
  const router = createRouter();
  const changesCache = new ChangesCache();
  router.get("/api/sessions/:id/changes", async (request, response, next) => {
    try {
      const { cwd } = changesSession(request);
      if (request.query.summary === "1") {
        const info = await changesCache.get(cwd, "summary", () => inspectChanges(cwd, { summary: true }));
        // Totals for the toast and board facts: branch and lines added/removed, without the patch.
        const lines = (key) => info.files.reduce((sum, file) => sum + (Number(file[key]) || 0), 0);
        return response.set("Cache-Control", "no-store").json(info.repo ? { repo: true, files: info.files.length, dirty: info.dirty, commits: info.commits.length, onBranch: info.onBranch, branch: info.branch, base: info.base, added: lines("added"), removed: lines("removed") } : { repo: false });
      }
      const full = await changesCache.get(cwd, "full", async () => { const [info, undo] = await Promise.all([inspectChanges(cwd), undoState(cwd).catch(() => ({}))]); return { ...info, undo }; });
      response.set("Cache-Control", "no-store").json(full);
    } catch (error) { next(error); }
  });
  // "Work on it": editor, SSH and clone for a session or project. Shell details only for this machine's admins.
  router.get("/api/sessions/:id/remote-access", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionVisible(request.profile.id, id)) return response.status(404).json({ error: "Agent not found." });
      const current = store.get(id);
      if (!current?.cwd) return response.status(404).json({ error: "Agent not found." });
      const view = await withGitScope(memberGitRoots(current), () => describeRemoteAccess({ kind: "session", name: current.name || id, cwd: current.cwd, tmuxSession: id, shell: hostOwnerRequest(request), canShip: sessionWritable(request.profile.id, id), repoState }));
      response.set("Cache-Control", "no-store").json(view);
    } catch (error) { next(error); }
  });
  router.get("/api/projects/:id/remote-access", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!PROJECT_PATTERN.test(id) || !projectVisible(request.profile.id, id)) return response.status(404).json({ error: "Project not found." });
      const project = projects.get(id);
      const root = projectRootOf(project);
      const sandboxed = Boolean(tmux.sandbox?.applies(project.profileId));
      const view = await withGitScope(sandboxed && root ? [root] : null, () => describeRemoteAccess({ kind: "project", name: project.name, cwd: root, shell: hostOwnerRequest(request), repoState }));
      response.set("Cache-Control", "no-store").json(view);
    } catch (error) { next(error); }
  });
  router.post("/api/sessions/:id/changes/merge", async (request, response, next) => {
    const push = request.body?.push !== false;
    if (push && !hostOwnerRequest(request)) return refuseHostGitHub(response);
    try { const current = changesSession(request); response.json(await mergeChanges(current.cwd, { push, roots: memberGitRoots(current) })); } catch (error) { if (error.conflict) return response.status(409).json({ error: error.message, conflict: true }); next(error); }
  });
  router.post("/api/sessions/:id/changes/pr", async (request, response, next) => {
    if (!hostOwnerRequest(request)) return refuseHostGitHub(response);
    try { response.json(await openPullRequest(changesSession(request).cwd)); } catch (error) { next(error); }
  });

  // Undoing an agent's work, always reversible.
  const undoAction = (action) => async (request, response, next) => {
    try { response.json(await action(changesSession(request).cwd, request.body || {})); } catch (error) { if (error.conflict) return response.status(409).json({ error: error.message, conflict: true }); next(error); }
  };
  router.post("/api/sessions/:id/changes/discard", undoAction((cwd) => discardChanges(cwd)));
  router.post("/api/sessions/:id/changes/discard/restore", undoAction((cwd) => restoreDiscard(cwd)));
  router.post("/api/sessions/:id/changes/rewind", undoAction((cwd, body) => rewindTo(cwd, body.commit)));
  router.post("/api/sessions/:id/changes/rewind/restore", undoAction((cwd) => restoreRewind(cwd)));
  return router;
}
