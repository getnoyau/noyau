// SPDX-License-Identifier: AGPL-3.0-only
// Specs that keep one worker busy for over 35 s in a row, measured on the test machine, the longest first: over 100 s, over 50 s, the others.
// Playwright starts the files in alphabetical order: a long one started last leaves the other workers idle, so these start first
// (docs/merge-queue.md). A file whose tests run in parallel counts for its longest test.
export const LONG_SPECS = [
  ["access-create-dry-run", "agent-conversation", "chrome-extension", "computer-control", "reconnect", "screen-control"],
  ["a11y-smoke", "admin-anatomy", "admin-update", "comment-own-answers", "demo-tour", "device-approval-real", "mission-browser-phone", "page-header",
    "project-files-narrow", "signed-out", "skills-catalogue", "skills-manager", "stable-loading", "steps-live-real", "unexpected-answers", "useful-comments",
    "vault-previous-values"],
  ["easy-address", "engine-priority", "home-resources", "mission-strip", "mobile-home-keyboard", "mobile-view-bar", "multichat", "noyau-loader", "peer-takeover",
    "phone-composer-menu", "playbook-run-qa", "quota-and-model", "server-lost", "setup-guide", "stop-agent", "telegram-settings", "todo-phone", "todo-timeline",
    "ui-tablet", "vault-stay", "voice-computer", "waiting-banner"],
].map((names) => names.map((name) => `${name}.spec.mjs`));

/** Playwright runs its projects in order: the long specs of "main" move to first projects, one per length, with the same options. */
export function longSpecsFirst(projects, longSpecs = LONG_SPECS) {
  const main = projects?.find((project) => project.name === "main");
  if (!main) return projects;
  const lengths = longSpecs.map((names) => names.map((file) => `**/${file}`));
  const long = lengths.map((files, index) => ({ ...main, name: `long-${index + 1}`, testMatch: files }));
  return [...long, ...projects.map((project) => (project === main ? { ...main, testIgnore: lengths.flat() } : project))];
}
