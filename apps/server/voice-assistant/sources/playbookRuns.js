// SPDX-License-Identifier: AGPL-3.0-only
// Playbook runs of the voice owner's visible projects: when each started and which steps closed when. No step content, no notes.
export const source = {
  name: "playbookRuns",
  create: (deps) => async () => {
    const owner = deps.owner?.();
    if (!owner) return [];
    const service = deps.playbooks();
    const rows = [];
    for (const [projectId, project] of Object.entries(deps.projects.all())) {
      if (!deps.projectVisible(owner, projectId)) continue;
      for (const run of service.runsOf(projectId)) {
        let book = null;
        try { book = service.book(run.playbookId); } catch { /* an unknown book keeps its id as title */ }
        const titles = new Map((book?.steps || []).map((step) => [step.id, step.title]));
        const steps = Object.entries(run.steps || {}).filter(([, step]) => step?.state === "done" && step.at).map(([id, step]) => ({ title: titles.get(id) || id, at: step.at }));
        rows.push({ id: run.id, title: book?.title || run.playbookId, project: project.name, projectId, status: run.status, startedAt: run.startedAt, updatedAt: run.updatedAt, steps });
      }
    }
    return rows;
  },
};
