// SPDX-License-Identifier: AGPL-3.0-only
// Bug-pattern pass: an agent reads the project's last merged work and lists problems seen at least twice, each with the
// test, lint rule or REVIEW.md line that would stop it. A report only. It runs on demand or every two weeks, as one
// automation per project, so the founder sees and edits it with the other automations.
import { createRouter } from "./routes/router.js";

export const BUG_PATTERN_MARKER = "[Noyau bug-pattern pass]";
export const BUG_PATTERN_EVERY_MINUTES = 14 * 1440;
export const BUG_PATTERN_HISTORY = 50;

export function bugPatternPrompt() {
  return [
    BUG_PATTERN_MARKER,
    `Find the bugs this repository keeps making. Read the last ${BUG_PATTERN_HISTORY} merged pull requests with gh (their review comments, the fixes that followed them and any revert). Without gh or a GitHub remote, read the last ${BUG_PATTERN_HISTORY} commits of the default branch with git log -p instead, fixes and reverts first.`,
    "Keep only problems found in at least two of them. For each one, check whether CI, a test, a lint rule or REVIEW.md already catches it, and skip it if so.",
    "For each problem left, propose exactly one of: a test, a lint rule, or one line for REVIEW.md (\"When <this part> changes, check <what broke there last time>\").",
    "Report as a list: the problem in one sentence, the pull requests or commits where it happened (links or short hashes), and the proposal. Say how many you read and which were unreadable. If nothing repeats, say so in one line.",
    "This is a report only: do not edit, create or delete files, do not commit, push, open pull requests or comment on GitHub. The founder decides what to apply.",
  ].join("\n\n");
}

const isPass = (task, projectId) => task.destination?.project === projectId && String(task.prompt || "").startsWith(BUG_PATTERN_MARKER);

/** The project's bug-pattern automation as the panel shows it, or null. */
export function passView(task) {
  if (!task) return null;
  return { id: task.id, scheduled: task.enabled, nextRunAt: task.nextRunAt ?? null, lastRun: task.lastRun || null };
}

/**
 * GET /api/projects/:id/bug-patterns, POST .../run, PUT .../schedule { on }. Owner only, from the interface: the pass
 * starts an agent on the owner's accounts. automations = AutomationService.
 */
export function bugPatternRoutes({ automations, assertProjectOwned, forbidden, projectName }) {
  const router = createRouter();
  const owner = (request) => {
    if (request.agentSessionId || request.apiTokenId) throw forbidden("Only the project owner can run the bug-pattern pass, from Noyau.");
    assertProjectOwned(request.profile.id, request.params.id);
    return { profileId: request.profile.id, projectId: request.params.id };
  };
  const find = ({ profileId, projectId }) => automations.list(profileId).find((task) => isPass(task, projectId)) || null;
  const ensure = async (scope) => find(scope) || (await automations.create(scope.profileId, {
    name: `Bug patterns · ${String(projectName(scope.projectId) || scope.projectId).slice(0, 60)}`,
    prompt: bugPatternPrompt(),
    enabled: false,
    trigger: { type: "every", everyMinutes: BUG_PATTERN_EVERY_MINUTES },
    // Unsupervised: reading 50 pull requests through gh would ask for every command. The prompt and the project's
    // guardrails keep it read-only; Claude only.
    destination: { mode: "new", project: scope.projectId, assistant: "claude", supervised: false },
  })).task;
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(owner(request), request)); } catch (error) { next(error); }
  };

  router.get("/api/projects/:id/bug-patterns", handle((scope) => ({ pass: passView(find(scope)), everyDays: BUG_PATTERN_EVERY_MINUTES / 1440 })));
  router.post("/api/projects/:id/bug-patterns/run", handle(async (scope) => {
    const task = await ensure(scope);
    const run = await automations.runNow(scope.profileId, task.id);
    return { run, pass: passView(find(scope)) };
  }));
  router.put("/api/projects/:id/bug-patterns/schedule", handle(async (scope, request) => {
    const task = await ensure(scope);
    await automations.update(scope.profileId, task.id, { enabled: request.body?.on === true });
    return { pass: passView(find(scope)) };
  }));
  return router;
}
