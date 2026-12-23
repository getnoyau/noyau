// SPDX-License-Identifier: AGPL-3.0-only
// Missions that never stall: an idle owner agent is nudged (and restarted when it is down), a blocked feature reaches the founder as a question,
// and a mission with no progress for a day tells the founder once. A feature in review waits for its merge, not for the agent: no nudge, no
// stalled notice, and it is done once its commit is on the default branch. Same door as the playbook watchdog; the notes live in the board (board.watch).
export const MISSION_TIMINGS = { idleMs: 30 * 60_000, stallMs: 24 * 3600_000, tickMs: 60_000, mergedMs: 5 * 60_000 };
export const MAX_NUDGES = 3;

export const questionTag = (boardId, featureId) => `mission-question-${boardId}-${featureId}`;
const DOWN = new Set(["stopped", "limited", "error"]);
const at = (value) => Date.parse(value || "") || 0;

export const nextFeature = (features) => features.find((feature) => feature.status === "inProgress") || features.find((feature) => feature.status === "planned") || null;

export class MissionWatchdog {
  // deps: projectIds(), boards(projectId), patch(projectId, slug, change), sessionOf(projectId, agentId) -> session id or null,
  // agentState(sessionId) -> { state, at }, restartAgent(sessionId, state), tell(sessionId, message), notifyQuestion(), clearQuestion(), notifyStalled(),
  // landed(projectId, sessionId, commit) -> true once merged, closeFeature(projectId, slug, featureId, commit).
  constructor({ deps, timings = {}, now = () => Date.now() }) {
    this.deps = deps;
    this.timings = { ...MISSION_TIMINGS, ...timings };
    this.now = now;
    this.busy = false;
    this.mergeChecks = new Map();
  }

  start() {
    this.timer = setInterval(() => void this.tick().catch(() => {}), this.timings.tickMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const projectId of await this.deps.projectIds()) {
        for (const board of await this.deps.boards(projectId)) await this.check(projectId, board).catch(() => {});
      }
    } finally { this.busy = false; }
  }

  // Closes the features in review whose commit was merged. Each one asks git every few minutes at most, or at once for a new commit.
  async closeMerged(projectId, board, sessionId) {
    let isChanged = false;
    for (const feature of board.features) {
      const commit = feature.status === "review" && feature.proof?.commit;
      if (!commit) continue;
      const key = `${projectId}/${board.id}/${feature.id}`;
      const last = this.mergeChecks.get(key);
      if (last?.commit === commit && this.now() - last.at < this.timings.mergedMs) continue;
      this.mergeChecks.set(key, { commit, at: this.now() });
      if (!await Promise.resolve(this.deps.landed?.(projectId, sessionId, commit)).catch(() => false)) continue;
      await this.deps.closeFeature(projectId, board.id, feature.id, commit);
      this.mergeChecks.delete(key);
      isChanged = true;
    }
    return isChanged;
  }

  async check(projectId, board) {
    const now = this.now();
    const { idleMs, stallMs } = this.timings;
    const open = board.features.filter((feature) => feature.status !== "done" && feature.status !== "review");
    const asking = open.filter((feature) => feature.status === "blocked" && feature.question?.text);
    const watch = board.watch || {};
    const moved = at(board.updatedAt);
    const sessionId = await this.deps.sessionOf(projectId, board.agentId);
    // The board just moved: the next pass reads it again.
    if (await this.closeMerged(projectId, board, sessionId)) return;
    const patches = [];
    let message = null;
    let restart = null;

    // A new question reaches the founder once, with its choices.
    for (const feature of asking) {
      if (watch.asked?.[feature.id] === feature.question.askedAt) continue;
      await Promise.resolve(this.deps.notifyQuestion?.(projectId, board, feature)).catch(() => {});
      patches.push((state) => ({ ...state, asked: { ...state.asked, [feature.id]: feature.question.askedAt } }));
    }

    // A question answered (from the card, or by the agent unblocking the feature) leaves the inbox.
    const live = new Set(asking.map((feature) => feature.id));
    for (const id of Object.keys(watch.asked || {})) {
      if (live.has(id)) continue;
      await Promise.resolve(this.deps.clearQuestion?.(projectId, board, id)).catch(() => {});
      patches.push((state) => { const { [id]: _gone, ...asked } = state.asked || {}; return { ...state, asked }; });
    }

    const state = sessionId ? await Promise.resolve(this.deps.agentState(sessionId)).catch(() => null) : null;
    const down = state && DOWN.has(state.state);
    const idleSince = Math.max(moved, state?.at || 0, watch.nudgedAt || 0);
    const target = nextFeature(open.filter((feature) => feature.status !== "blocked"));
    const questionless = open.find((feature) => feature.status === "blocked" && !feature.question?.text && !watch.noQuestion?.[feature.id]);

    // Progress resets the notes of the feature that moved, and every stalled mark.
    if (watch.seenAt !== board.updatedAt) {
      patches.push((current) => ({ ...current, seenAt: board.updatedAt, stalled: {}, stallNotified: null, features: Object.fromEntries(Object.entries(current.features || {}).filter(([id, note]) => board.features.find((feature) => feature.id === id)?.updatedAt === note.at)) }));
    }

    const feature = target || questionless;
    if (sessionId && state && feature) {
      const note = (watch.features || {})[feature.id] || { nudges: 0 };
      const idle = state.state !== "working" && now - idleSince >= idleMs;
      if ((idle || watch.resumePending) && !(watch.resumePending && down)) {
        if (watch.resumePending && !down) {
          message = nudgeText(board, feature, { questionless: feature === questionless });
          patches.push((current) => ({ ...current, resumePending: false, nudgedAt: now }));
        } else if (idle && note.nudges >= MAX_NUDGES) {
          if (!watch.stallNotified) {
            await Promise.resolve(this.deps.notifyStalled?.(projectId, board, feature, { reason: "nudges" })).catch(() => {});
            patches.push((current) => ({ ...current, stallNotified: board.updatedAt || "none", stalled: { ...current.stalled, [feature.id]: true } }));
          }
        } else if (idle) {
          const nudge = (current) => ({ ...current, nudgedAt: now, stalled: { ...current.stalled, [feature.id]: true }, features: { ...current.features, [feature.id]: { at: feature.updatedAt, nudges: note.nudges + 1 } }, ...(questionless === feature ? { noQuestion: { ...current.noQuestion, [feature.id]: true } } : {}) });
          if (down) { restart = state.state; patches.push((current) => ({ ...nudge(current), resumePending: true })); } else { message = nudgeText(board, feature, { questionless: feature === questionless }); patches.push(nudge); }
        }
      }
    }

    // Nothing moved for a day and nothing waits for the founder: they hear it once, with the stuck feature.
    if (!asking.length && open.length && now - moved >= stallMs && !watch.stallNotified) {
      await Promise.resolve(this.deps.notifyStalled?.(projectId, board, nextFeature(open) || open[0], { reason: "idle" })).catch(() => {});
      patches.push((current) => ({ ...current, stallNotified: board.updatedAt || "none" }));
    }

    if (patches.length) await this.deps.patch(projectId, board.id, (current) => patches.reduce((value, change) => change(value), { ...current }));
    if (restart) await Promise.resolve(this.deps.restartAgent(sessionId, restart)).catch(() => {});
    if (message) await Promise.resolve(this.deps.tell(sessionId, message)).catch(() => {});
  }
}

export function nudgeText(board, feature, { questionless = false } = {}) {
  if (questionless) return `[Noyau] Mission "${board.title}": the feature "${feature.title}" (#${feature.id}) is blocked without a question, so the founder cannot answer it. Add the exact question: noyau-board progress ${board.id} set ${feature.id} --status blocked --question "..." [--choices "A|B"].`;
  return `[Noyau] Mission "${board.title}": continue with "${feature.title}" (#${feature.id}). If you need the founder, mark it blocked with the exact question: noyau-board progress ${board.id} set ${feature.id} --status blocked --question "..." [--choices "A|B"]. Otherwise do the work and record its proof.`;
}
