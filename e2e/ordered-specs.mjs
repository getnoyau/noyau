// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import path from "node:path";

// A run of a few specs splits their tests between its workers (playwright.config.mjs), except those whose tests share something (a server,
// a variable, an order): each of these files keeps one worker and its order. They are found by reading them, so there is no list to keep.

// These share nothing, but a page of theirs takes up to 500 MB: eight at once left the test machine 750 MB. One worker each.
export const HEAVY_SPECS = ["access-create-dry-run", "admin-anatomy"].map((name) => `${name}.spec.mjs`);

// Measured with 8 workers: 3 files 37 -> 20 s, 12 files 48 -> 35 s, 24 and 48 files 3 % slower, 228 files 6 % slower. Whole files fill the
// workers of a long run by themselves.
const MAX_SPLIT_FILES = 12;

const namedSpecs = (argv) => argv.filter((arg) => /\.spec\.mjs(:\d+)*$/.test(arg)).map((arg) => arg.replace(/(:\d+)*$/, ""));

/** Whether a Playwright command names few enough spec files for its tests to be split between the workers. */
export function isSmallRun(argv) {
  const files = namedSpecs(argv);
  return files.length > 0 && new Set(files).size <= MAX_SPLIT_FILES && !argv.some((arg) => arg.startsWith("--shard"));
}

/** The spec files among those a command names whose tests must keep one worker. Playwright takes a name as a part of the path: so does this. */
export async function orderedSpecs(argv, folder = import.meta.dirname) {
  const { Linter } = await import("eslint");
  const names = namedSpecs(argv).map((file) => path.basename(file));
  const files = fs.readdirSync(folder).filter((file) => names.some((name) => file.endsWith(name)));
  return files.filter((file) => HEAVY_SPECS.includes(file) || sharedState(fs.readFileSync(path.join(folder, file), "utf8"), Linter).length);
}

/** Playwright runs its projects in order. Each project is split by test, and its ordered specs go to a project of their own, with the same options. */
export function splitByTest(projects, orderedFiles) {
  if (!projects) return projects;
  return projects.flatMap((project) => {
    const own = project.testMatch ? orderedFiles.filter((file) => project.testMatch.includes(`**/${file}`)) : orderedFiles;
    const files = own.map((file) => `**/${file}`);
    const ignored = [project.testIgnore ?? []].flat();
    const ordered = { ...project, name: `${project.name}-ordered`, testMatch: files };
    return [...(files.length ? [ordered] : []), { ...project, fullyParallel: true, testIgnore: [...ignored, ...files] }];
  });
}

const SHARED_HOOKS = new Set(["beforeAll", "afterAll"]);
const CHANGING_METHODS = new Set(["add", "clear", "copyWithin", "delete", "fill", "pop", "push", "reverse", "set", "shift", "sort", "splice", "unshift"]);

const calledName = (node) => (node.callee.type === "MemberExpression" ? node.callee.property.name : node.callee.name);
const modeOf = (node) => {
  if (node.type !== "CallExpression" || calledName(node) !== "configure" || node.arguments[0]?.type !== "ObjectExpression") return null;
  return node.arguments[0].properties.find((property) => property.key?.name === "mode")?.value.value ?? null;
};

// ESLint rule: state shared by the tests of one spec file. A file that declares mode "parallel" for itself has already chosen.
const sharedStateRule = {
  meta: { type: "problem", schema: [], messages: { shared: "{{what}}" } },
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

/** What the tests of a spec share. A file that cannot be read says so here too: it keeps one worker, and Playwright reports the error. */
export function sharedState(source, Linter) {
  return new Linter().verify(source, { plugins: { e2e: { rules: { shared: sharedStateRule } } }, rules: { "e2e/shared": "error" }, linterOptions: { reportUnusedDisableDirectives: "off", noInlineConfig: true } }).map(({ message }) => message);
}
