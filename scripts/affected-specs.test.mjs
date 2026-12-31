// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ALL, buildGraph, closure, dependencyChanges, isVersionOnlyChange, parseBareImports, parseImports, resolveImport, selectSpecs, specDependencies } from "./affected-specs.mjs";

// A tiny repository: the app with an eager shell and two lazy views, a harness page, a site spec and a server spec.
const sources = new Map(Object.entries({
  "apps/web/index.html": `<script type="module" src="/src/main.jsx"></script>`,
  "apps/web/src/main.jsx": `import { Shell } from "./shell.jsx";\nimport "./shell.css";`,
  "apps/web/src/shell.jsx": `const Notes = React.lazy(() => import("./notes.jsx"));\nconst Palette = React.lazy(() => import("./palette.jsx"));`,
  "apps/web/src/shell.css": `@import "./card.css";`,
  "apps/web/src/card.css": "",
  "apps/web/src/notes.jsx": `import { Editor } from "./editor";`,
  "apps/web/src/editor.jsx": `import katex from "katex";\nimport "katex/dist/katex.css";`,
  "apps/web/src/palette.jsx": `import { FitAddon } from "@xterm/addon-fit";`,
  "apps/web/src/sharing.jsx": `export const Share = 1;`,
  "apps/web/src/zip.js": `import { unzip } from "fflate";`,
  "apps/server/index.js": `import "./routes.js";`,
  "apps/server/routes.js": `const { WebSocketServer } = require("ws");`,
  "apps/site/pages.mjs": "",
  "scripts/build-site.mjs": `import { marked } from "marked";`,
  "e2e/sharing.html": `<script type="module" src="/e2e/sharing.jsx"></script>`,
  "e2e/sharing.jsx": `import { Share } from "../apps/web/src/sharing.jsx";`,
  "e2e/isolated-noyau.mjs": "",
  "e2e/helper.mjs": "",
  "e2e/shared-helper.mjs": "",
  "e2e/fixtures/report.pdf": "",
  "e2e/a11y-smoke.spec.mjs": `import AxeBuilder from "@axe-core/playwright";\nimport { shared } from "./shared-helper.mjs";\ntest("home", async ({ page }) => { await page.goto("/"); });`,
  "e2e/notes.spec.mjs": `import { shared } from "./shared-helper.mjs";\ntest("notes", async ({ page }) => { await page.goto("/?view=notes"); });`,
  "e2e/home.spec.mjs": `import { shared } from "./shared-helper.mjs";\ntest("home and its terminal", async ({ page }) => { await page.goto("/"); });`,
  "e2e/sharing.spec.mjs": `import { helper } from "./helper.mjs";\ntest("share", async ({ page }) => { await page.goto("/e2e/sharing.html"); await upload("report.pdf"); });`,
  "e2e/server.spec.mjs": `import { startIsolatedNoyau } from "./isolated-noyau.mjs";\ntest("boot", async ({ page }) => { await page.goto(\`\${noyau.url}/\`); });`,
  "apps/server/unused-dep.test.js": `import sharp from "sharp";`,
  "e2e/site.spec.mjs": `test("site", async ({ page }) => { await page.goto(\`\${site}/\`); });`,
}));
const graph = buildGraph(sources);
const select = (changed, options = {}) => selectSpecs(changed, { sources, graph, withSmoke: false, ...options });

test("imports: static, dynamic, css and html scripts; bare packages left out", () => {
  const found = parseImports(`import React from "react";\nimport { a } from "./a.js";\nexport * from "../b.js";\nimport "./c.css";\nconst D = import("./d.jsx");\n@import url("./e.css");\n<script type="module" src="/src/main.jsx?v=1"></script>`);
  assert.deepEqual(found.map(({ specifier, isDynamic }) => `${specifier}${isDynamic ? " (dynamic)" : ""}`).sort(), ["../b.js", "./a.js", "./c.css", "./d.jsx (dynamic)", "./e.css", "/src/main.jsx"]);
});

test("vite paths: /e2e/ from the repository, other root paths from apps/web or its public folder", () => {
  const files = new Set(["e2e/page.jsx", "apps/web/src/main.jsx", "apps/web/public/theme-boot.js", "apps/web/src/editor.jsx"]);
  const has = (file) => files.has(file);
  assert.equal(resolveImport("e2e/page.html", "/e2e/page.jsx", has), "e2e/page.jsx");
  assert.equal(resolveImport("apps/web/index.html", "/src/main.jsx", has), "apps/web/src/main.jsx");
  assert.equal(resolveImport("apps/web/index.html", "/theme-boot.js", has), "apps/web/public/theme-boot.js");
  assert.equal(resolveImport("apps/web/src/notes.jsx", "./editor", has), "apps/web/src/editor.jsx");
  assert.equal(resolveImport("apps/web/src/notes.jsx", "./missing.js", has), null);
});

test("closure follows dynamic imports only when asked", () => {
  assert.ok(closure(graph, ["apps/web/index.html"]).has("apps/web/src/editor.jsx"));
  assert.ok(!closure(graph, ["apps/web/index.html"], () => false).has("apps/web/src/notes.jsx"));
});

test("an app spec gets the eager app and unlisted lazy modules, and the hinted views only when it names them", () => {
  const home = specDependencies("e2e/home.spec.mjs", { sources, graph }).files;
  assert.ok(home.has("apps/web/src/card.css"));
  assert.ok(home.has("apps/web/src/palette.jsx"), "a lazy module without hint is loaded by every app spec");
  assert.ok(!home.has("apps/web/src/notes.jsx"), "notes is a hinted view");
  assert.ok(specDependencies("e2e/notes.spec.mjs", { sources, graph }).files.has("apps/web/src/editor.jsx"));
  const sharing = specDependencies("e2e/sharing.spec.mjs", { sources, graph }).files;
  assert.ok(sharing.has("apps/web/src/sharing.jsx"));
  assert.ok(!sharing.has("apps/web/src/main.jsx"), "a harness spec does not load the app");
});

test("a changed module selects the specs that load it", () => {
  assert.deepEqual(select(["apps/web/src/editor.jsx"]).specs, ["e2e/notes.spec.mjs"]);
  assert.deepEqual(select(["apps/web/src/card.css"]).specs, ["e2e/a11y-smoke.spec.mjs", "e2e/home.spec.mjs", "e2e/notes.spec.mjs", "e2e/server.spec.mjs"]);
  assert.deepEqual(select(["e2e/sharing.jsx"]).specs, ["e2e/sharing.spec.mjs"]);
  assert.deepEqual(select(["apps/server/routes.js"]).specs, ["e2e/server.spec.mjs"]);
  assert.deepEqual(select(["apps/site/pages.mjs"]).specs, ["e2e/site.spec.mjs"]);
  assert.deepEqual(select(["docs/readme.md", "scripts/tool.mjs"]).specs, []);
});

test("a changed spec or snapshot selects that spec; the smoke set is always there", () => {
  assert.deepEqual(select(["e2e/home.spec.mjs-snapshots/home.png", "e2e/notes.spec.mjs", "e2e/removed.spec.mjs"]).specs, ["e2e/home.spec.mjs", "e2e/notes.spec.mjs"]);
  assert.deepEqual(select([], { withSmoke: true }).specs, ["e2e/a11y-smoke.spec.mjs"]);
});

test("config, tokens and shared helpers run the full suite; a narrow helper or fixture runs its specs", () => {
  for (const file of ["playwright.config.mjs", "apps/web/src/design/tokens.css", "e2e/shared-helper.mjs"]) assert.equal(select([file]).specs, ALL, file);
  assert.deepEqual(select(["e2e/helper.mjs"]).specs, ["e2e/sharing.spec.mjs"]);
  assert.deepEqual(select(["e2e/fixtures/report.pdf"]).specs, ["e2e/sharing.spec.mjs"]);
  assert.equal(select(["e2e/fixtures/unused.bin"]).specs, ALL, "a helper no spec names runs everything");
});

test("a version bump alone is not a package change", () => {
  const before = JSON.stringify({ name: "noyau", version: "1.0.0", packages: { "": { version: "1.0.0" } }, dependencies: { a: "1" } });
  assert.equal(isVersionOnlyChange(before, before.replaceAll("1.0.0", "1.0.1")), true);
  assert.equal(isVersionOnlyChange(before, before.replace('"a":"1"', '"a":"2"')), false);
  assert.equal(isVersionOnlyChange("", before), false);
});

test("bare imports name their package, scoped or not; relative paths and URLs are left out", () => {
  const names = parseBareImports(`import React from "react";\nimport "@xterm/xterm/css/xterm.css";\nconst pty = require("node-pty");\nimport fs from "node:fs";\nimport "./local.js";\n@import "katex/dist/katex.css";\nconst m = import("mermaid");`);
  assert.deepEqual([...names].sort(), ["@xterm/xterm", "katex", "mermaid", "node-pty", "react"]);
});

const pkg = (fields) => JSON.stringify({ name: "noyau", version: "1.0.0", scripts: { test: "node --test" }, ...fields });
const lock = (packages) => JSON.stringify({ lockfileVersion: 3, packages: { "": { version: "1.0.0" }, ...packages } });

test("dependency changes: declared packages, lockfile-only bumps, transitive packages and other fields", () => {
  const before = { packageJson: pkg({ dependencies: { "@xterm/xterm": "^5.5.0" }, devDependencies: { vite: "^7.0.0" } }), lock: lock({ "node_modules/@xterm/xterm": { version: "5.5.0" }, "node_modules/vite": { version: "7.3.0" }, "node_modules/rollup": { version: "4.1.0" }, "node_modules/vite/node_modules/esbuild": { version: "0.25.0" } }) };
  assert.deepEqual(dependencyChanges(before, before), { direct: [], transitive: [], otherFields: [] });
  const xterm6 = { packageJson: before.packageJson.replace("^5.5.0", "^6.0.0"), lock: before.lock.replace('"5.5.0"', '"6.0.0"') };
  assert.deepEqual(dependencyChanges(before, xterm6), { direct: ["@xterm/xterm"], transitive: [], otherFields: [] });
  const viteInRange = { packageJson: before.packageJson, lock: before.lock.replace('"7.3.0"', '"7.3.8"').replace('"0.25.0"', '"0.25.1"') };
  assert.deepEqual(dependencyChanges(before, viteInRange), { direct: ["vite"], transitive: ["esbuild"], otherFields: [] }, "a declared package bumped in the lockfile only is still direct");
  const rollup = { packageJson: before.packageJson.replace('"scripts":{"test":"node --test"}', '"scripts":{"test":"node --test --x"},"overrides":{"rollup":"4.2.0"}'), lock: before.lock.replace('"4.1.0"', '"4.2.0"') };
  assert.deepEqual(dependencyChanges(before, rollup), { direct: [], transitive: ["rollup"], otherFields: ["scripts"] });
  assert.equal(dependencyChanges(before, { ...before, lock: "{" }), null);
});

test("a dependency change selects the specs reaching its importers, plus the smoke specs", () => {
  const changes = (direct, transitive = [], otherFields = []) => ({ direct, transitive, otherFields });
  const files = ["package.json", "package-lock.json"];
  assert.equal(select(files).specs, ALL, "package files without a readable diff run everything");
  const katex = select(files, { packageChanges: changes(["katex"]) });
  assert.deepEqual(katex.specs, ["e2e/a11y-smoke.spec.mjs", "e2e/notes.spec.mjs"], "smoke even with --no-smoke");
  assert.ok(katex.reasons.includes("e2e/notes.spec.mjs: katex changed, imported by apps/web/src/editor.jsx"));
  assert.deepEqual(select(files, { packageChanges: changes(["@xterm/addon-fit"]) }).specs, ["e2e/a11y-smoke.spec.mjs", "e2e/home.spec.mjs"], "xterm: only specs naming the terminal");
  assert.deepEqual(select(["package-lock.json"], { packageChanges: changes(["ws"]) }).specs, ["e2e/a11y-smoke.spec.mjs", "e2e/server.spec.mjs"]);
  assert.deepEqual(select(files, { packageChanges: changes(["marked"]) }).specs, ["e2e/a11y-smoke.spec.mjs", "e2e/site.spec.mjs"], "site build dependencies reach the site spec");
  assert.deepEqual(select(files, { packageChanges: changes(["@axe-core/playwright"]) }).specs, ["e2e/a11y-smoke.spec.mjs"]);
  for (const name of ["vite", "@vitejs/plugin-react", "eslint", "typescript", "@types/node", "stylelint", "@playwright/test"]) {
    const { specs, reasons } = select(files, { packageChanges: changes([name]) });
    assert.deepEqual(specs, ["e2e/a11y-smoke.spec.mjs"], name);
    assert.match(reasons.join("\n"), name === "@playwright/test" ? /test runner/ : /build tooling/, name);
  }
  const unused = select(files, { packageChanges: changes(["sharp"]) });
  assert.deepEqual(unused.specs, ["e2e/a11y-smoke.spec.mjs"]);
  assert.match(unused.reasons.join("\n"), /sharp: imported by no app, server, site or test file/, "unit test files are not importers");
  assert.match(select(files, { packageChanges: changes(["fflate"]) }).reasons.join("\n"), /fflate: imported by apps\/web\/src\/zip\.js, reached by no spec/);
  const lockOnly = select(["package-lock.json"], { packageChanges: changes([], ["esbuild", "rollup"], ["scripts"]) });
  assert.deepEqual(lockOnly.specs, ["e2e/a11y-smoke.spec.mjs"]);
  assert.match(lockOnly.reasons.join("\n"), /2 transitive packages changed in the lockfile \(esbuild, rollup\): smoke specs/);
  assert.match(lockOnly.reasons.join("\n"), /package\.json scripts changed/);
});

test("the vite config runs the build, the checks and the smoke specs, not the full suite", () => {
  const { specs, reasons } = select(["vite.config.js"]);
  assert.deepEqual(specs, ["e2e/a11y-smoke.spec.mjs"]);
  assert.match(reasons[0], /vite\.config\.js changed, build configuration/);
});

test("strict: a file that selects nothing asks for every spec, unless no spec can read it", () => {
  const strict = (file) => select([file], { isStrict: true }).specs;
  for (const file of ["playbooks/x-account.json", "apps/web/src/locales/fr.json", "apps/web/public/logo.svg", "scripts/noyau-agent.mjs", "Dockerfile"]) {
    assert.equal(strict(file), ALL, file);
    assert.deepEqual(select([file]).specs, [], file);
  }
  for (const file of ["scripts/perf/bundle-budget.json", "changelog.d/fix-x.json", "docs/adr/0001-x.md", "docs/plugins.md", "AGENTS.md", "scripts/merge-gate.mjs", "scripts/merge-queue.test.mjs", ".claude/skills/verify/SKILL.md"]) assert.deepEqual(strict(file), [], file);
  assert.deepEqual(strict("apps/site/pages.mjs"), ["e2e/site.spec.mjs"]);
});

test("--direct compares the two commits themselves: what only the first one had counts too", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-affected-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", ...args], { cwd: root, encoding: "utf8" }).trim();
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const commit = (message) => { git("add", "-A"); git("commit", "-qm", message); return git("rev-parse", "HEAD"); };
  const packageJson = (version) => write("package.json", JSON.stringify({ name: "x", version }));
  const select = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, "affected-specs.mjs"), "--no-smoke", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  git("init", "-q", "-b", "main");
  packageJson("1.0.0");
  for (const name of ["a", "b"]) { write(`apps/${name}.js`, "export default 1;\n"); write(`e2e/${name}.spec.mjs`, `import "../apps/${name}.js";\n`); }
  const main = commit("main");
  write("apps/a.js", "export default 2;\n"); packageJson("1.0.1");
  const proven = commit("a changes");
  git("checkout", "-q", main);
  write("apps/b.js", "export default 2;\n"); packageJson("1.0.2");
  const head = commit("b changes, a left");
  assert.deepEqual(select("--base", proven, "--head", head), ["e2e/b.spec.mjs"]);
  assert.deepEqual(select("--direct", "--base", proven, "--head", head), ["e2e/a.spec.mjs", "e2e/b.spec.mjs"]);
  assert.deepEqual(select("--direct", "--base", head, "--head", head), []);
});
