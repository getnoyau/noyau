// SPDX-License-Identifier: AGPL-3.0-only
// A run of a few specs splits their tests between its workers (playwright.config.mjs), except these: their tests share something
// (a server, a variable, an order), so each file keeps one worker and its order. The lint rule below refuses any other spec that shares
// state, and test/e2e-ordered-specs.test.js an entry that no longer needs to be here.
export const ORDERED_SPECS = [
  "backup", "comment-account-lease", "computer-control-real", "core-agent-terms", "device-approval-real", "dictation-clients", "dictation-long",
  "engine-admin", "engine-priority", "engine-switch-server", "html-viewer", "language-tables", "lazy-page-loading", "manage-skills-real",
  "missions-boards", "obsidian-sync", "offline-stale-build", "own-agent-isolation", "peer-many", "peer-pairing", "peer-takeover", "perf-load",
  "phone-approval-real", "playbook-brand-images", "playbook-first-run", "playbook-form-ai", "playbook-questions", "playbook-run-qa",
  "plugin-frame-bridge", "plugin-frame-extras", "plugin-frame-link", "plugin-navigation", "plugin-notification-links", "plugin-project-data",
  "plugin-project-logo", "plugin-upload", "plugin-video-still", "plugins-server", "plugins-third-party", "project-trust", "pseudo-locale",
  "remote-control-button", "sandbox-file-upload", "service-worker-offline", "session-changes", "site-capture", "site", "skill-rights", "skills-manager",
  "stable-loading", "stable-nav", "storage-maintenance", "stuck-browser-storage", "subscription-shares", "subscriptions-host-plan", "subscriptions",
  "systems", "terminal-view", "thread-pins-shared", "todo-phone", "todo-render-steps", "todo-table-server", "todo-unreachable", "useful-comments",
  "vault-previous-values", "vault-stay", "voice-agenda", "voice-assistant", "voice-commands", "voice-computer", "voice-delegate", "voice-engine-failure", "voice-intents",
  "voice-plugin-declared", "voice-plugin-pages", "voice-propose", "voice-speech", "voice-two-windows", "waiting-banner",
].map((name) => `${name}.spec.mjs`);

// These share nothing, but a page of theirs takes up to 500 MB: eight at once left the test machine 750 MB. One worker each.
export const HEAVY_SPECS = ["access-create-dry-run", "admin-anatomy"].map((name) => `${name}.spec.mjs`);

// Measured with 8 workers: 3 files 37 -> 20 s, 12 files 48 -> 35 s, 24 and 48 files 3 % slower, 228 files 6 % slower. Whole files fill the
// workers of a long run by themselves.
const MAX_SPLIT_FILES = 12;

/** Whether a Playwright command names few enough spec files for its tests to be split between the workers. */
export function isSmallRun(argv) {
  const files = argv.filter((arg) => /\.spec\.mjs(:\d+)*$/.test(arg)).map((arg) => arg.replace(/(:\d+)*$/, ""));
  return files.length > 0 && new Set(files).size <= MAX_SPLIT_FILES && !argv.some((arg) => arg.startsWith("--shard"));
}

/** Playwright runs its projects in order. Each project is split by test, and its ordered specs go to a project of their own, with the same options. */
export function splitByTest(projects, orderedSpecs = [...ORDERED_SPECS, ...HEAVY_SPECS]) {
  if (!projects) return projects;
  return projects.flatMap((project) => {
    const own = project.testMatch ? orderedSpecs.filter((file) => project.testMatch.includes(`**/${file}`)) : orderedSpecs;
    const files = own.map((file) => `**/${file}`);
    const ignored = [project.testIgnore ?? []].flat();
    const ordered = { ...project, name: `${project.name}-ordered`, testMatch: files };
    return [...(files.length ? [ordered] : []), { ...project, fullyParallel: true, testIgnore: [...ignored, ...files] }];
  });
}

const SHARED_HOOKS = new Set(["beforeAll", "afterAll"]);
const CHANGING_METHODS = new Set(["add", "clear", "copyWithin", "delete", "fill", "pop", "push", "reverse", "set", "shift", "sort", "splice", "unshift"]);
const MESSAGE = "This spec shares {{what}} between its tests, which run on several workers: give each test its own, or add the file to ORDERED_SPECS in e2e/ordered-specs.mjs.";

const calledName = (node) => (node.callee.type === "MemberExpression" ? node.callee.property.name : node.callee.name);
const modeOf = (node) => {
  if (node.type !== "CallExpression" || calledName(node) !== "configure" || node.arguments[0]?.type !== "ObjectExpression") return null;
  return node.arguments[0].properties.find((property) => property.key?.name === "mode")?.value.value ?? null;
};

/** ESLint rule: state shared by the tests of one spec file. A file that declares mode "parallel" for itself has already chosen. */
export const sharedStateRule = {
  meta: { type: "problem", schema: [], messages: { shared: MESSAGE } },
  create(context) {
    const isParallel = context.sourceCode.ast.body.some((statement) => statement.type === "ExpressionStatement" && modeOf(statement.expression) === "parallel");
    if (isParallel) return {};
    const report = (node, what) => context.report({ node, messageId: "shared", data: { what } });
    // Read by several tests: declared in the file itself, or in the body of a describe.
    const isShared = (node) => {
      for (let outer = node.parent; outer; outer = outer.parent) {
        if (outer.type === "Program") return true;
        if (/Function/.test(outer.type)) {
          const call = outer.parent;
          if (call.type !== "CallExpression" || !/\bdescribe\b/.test(context.sourceCode.getText(call.callee))) return false;
        }
      }
      return true;
    };
    const isChanged = ({ identifier }) => {
      let node = identifier;
      while (node.parent.type === "MemberExpression" && node.parent.object === node) node = node.parent;
      if (node === identifier) return false;
      const { parent } = node;
      return (parent.type === "AssignmentExpression" && parent.left === node) || parent.type === "UpdateExpression" || (parent.type === "UnaryExpression" && parent.operator === "delete")
        || (parent.type === "CallExpression" && parent.callee === node && CHANGING_METHODS.has(node.property.name));
    };
    return {
      VariableDeclaration(node) {
        if (!isShared(node)) return;
        for (const variable of context.sourceCode.getDeclaredVariables(node)) {
          if (variable.references.some((reference) => (reference.isWrite() && !reference.init) || isChanged(reference))) report(node, `the variable "${variable.name}"`);
        }
      },
      CallExpression(node) {
        const name = calledName(node);
        if (SHARED_HOOKS.has(name)) report(node, name);
        if (modeOf(node) === "serial") report(node, "an order (mode \"serial\")");
        if (name === "listen" && typeof node.arguments[0]?.value === "number" && node.arguments[0].value > 0) report(node, `the port ${node.arguments[0].value}`);
      },
    };
  },
};
