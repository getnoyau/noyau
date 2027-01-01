// SPDX-License-Identifier: AGPL-3.0-only
// Specs that keep one worker busy for over 20 s in a row, measured on the test machine, the longest first: over 100 s, over 30 s, the others.
// Playwright starts the files in alphabetical order: a long one started last leaves the other workers idle, so these start first
// (docs/merge-queue.md). A file whose tests run in parallel counts for its longest test.
export const LONG_SPECS = [
  ["comment-own-answers", "project-browser"],
  ["playbook-checkpoints", "reconnect", "screen-control-live", "server-lost"],
  ["access-create-dry-run", "comment-account-lease", "device-approval-real", "setup-real", "steps-live-real", "stop-agent", "useful-comments"],
].map((names) => names.map((name) => `${name}.spec.mjs`));

/** Playwright runs its projects in order: the long specs of "main" move to first projects, one per length, with the same options. */
export function longSpecsFirst(projects, longSpecs = LONG_SPECS) {
  const main = projects?.find((project) => project.name === "main");
  if (!main) return projects;
  const lengths = longSpecs.map((names) => names.map((file) => `**/${file}`));
  const long = lengths.map((files, index) => ({ ...main, name: `long-${index + 1}`, testMatch: files }));
  return [...long, ...projects.map((project) => (project === main ? { ...main, testIgnore: lengths.flat() } : project))];
}
