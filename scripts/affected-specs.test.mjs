// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ALL, buildGraph, closure, isVersionOnlyChange, parseImports, resolveImport, selectSpecs, specDependencies } from "./affected-specs.mjs";

// A tiny repository: the app with an eager shell and two lazy views, a harness page, a site spec and a server spec.
const sources = new Map(Object.entries({
  "apps/web/index.html": `<script type="module" src="/src/main.jsx"></script>`,
  "apps/web/src/main.jsx": `import { Shell } from "./shell.jsx";\nimport "./shell.css";`,
  "apps/web/src/shell.jsx": `const Notes = React.lazy(() => import("./notes.jsx"));\nconst Palette = React.lazy(() => import("./palette.jsx"));`,
  "apps/web/src/shell.css": `@import "./card.css";`,
  "apps/web/src/card.css": "",
  "apps/web/src/notes.jsx": `import { Editor } from "./editor";`,
  "apps/web/src/editor.jsx": "",
  "apps/web/src/palette.jsx": "",
  "apps/web/src/sharing.jsx": `export const Share = 1;`,
  "apps/server/index.js": `import "./routes.js";`,
  "apps/server/routes.js": "",
  "apps/site/pages.mjs": "",
  "e2e/sharing.html": `<script type="module" src="/e2e/sharing.jsx"></script>`,
  "e2e/sharing.jsx": `import { Share } from "../apps/web/src/sharing.jsx";`,
  "e2e/isolated-noyau.mjs": "",
  "e2e/helper.mjs": "",
  "e2e/shared-helper.mjs": "",
  "e2e/fixtures/report.pdf": "",
  "e2e/a11y-smoke.spec.mjs": `import { shared } from "./shared-helper.mjs";\ntest("home", async ({ page }) => { await page.goto("/"); });`,
  "e2e/notes.spec.mjs": `import { shared } from "./shared-helper.mjs";\ntest("notes", async ({ page }) => { await page.goto("/?view=notes"); });`,
  "e2e/home.spec.mjs": `import { shared } from "./shared-helper.mjs";\ntest("home", async ({ page }) => { await page.goto("/"); });`,
  "e2e/sharing.spec.mjs": `import { helper } from "./helper.mjs";\ntest("share", async ({ page }) => { await page.goto("/e2e/sharing.html"); await upload("report.pdf"); });`,
  "e2e/server.spec.mjs": `import { startIsolatedNoyau } from "./isolated-noyau.mjs";\ntest("boot", async ({ page }) => { await page.goto(\`\${noyau.url}/\`); });`,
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
  for (const file of ["package.json", "playwright.config.mjs", "vite.config.js", "apps/web/src/design/tokens.css", "e2e/shared-helper.mjs"]) assert.equal(select([file]).specs, ALL, file);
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
