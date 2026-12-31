// SPDX-License-Identifier: AGPL-3.0-only
// Specs that keep one worker busy for over 50 s in a row, measured on the test machine. Playwright starts the files in
// alphabetical order: a long one started last leaves the other workers idle, so these start first (docs/merge-queue.md).
// Splitting them into parallel tests costs more than it gains there; a run of a few specs does it (ordered-specs.mjs).
export const LONG_SPECS = [
  "a11y-smoke", "access-create-dry-run", "admin-anatomy", "admin-update", "agent-conversation", "chrome-extension", "demo-tour", "engine-priority",
  "mission-browser-phone", "playbook-run-qa", "project-files-narrow", "reconnect", "screen-control", "skills-catalogue", "skills-manager", "stable-loading",
  "todo-timeline", "ui-tablet", "unexpected-answers", "useful-comments",
].map((name) => `${name}.spec.mjs`);

/** Playwright runs its projects in order: the long specs of "main" move to a first project, with the same options. */
export function longSpecsFirst(projects, longSpecs = LONG_SPECS) {
  const main = projects?.find((project) => project.name === "main");
  if (!main) return projects;
  const files = longSpecs.map((file) => `**/${file}`);
  return [{ ...main, name: "long", testMatch: files }, ...projects.map((project) => (project === main ? { ...main, testIgnore: files } : project))];
}
