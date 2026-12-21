// SPDX-License-Identifier: AGPL-3.0-only
// The voice owner's automations (cron, every, once; webhook ones have no date), with their latest runs.
export const source = {
  name: "automations",
  create: (deps) => async () => {
    const owner = deps.owner?.();
    if (!owner) return [];
    return deps.automations().list(owner).map((task) => ({
      id: task.id, name: task.name, enabled: task.enabled, project: task.destination?.project || null, trigger: task.trigger, scheduleLabel: task.scheduleLabel, nextRunAt: task.nextRunAt,
      runs: (task.runs || []).slice(0, 20).map((run) => ({ at: run.at, status: run.status })),
    }));
  },
};
