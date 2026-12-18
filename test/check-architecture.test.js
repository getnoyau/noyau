// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkArchitecture } from "../scripts/check-architecture.mjs";

function tree(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-arch-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

test("the repository follows its dependency rules", () => {
  assert.deepEqual(checkArchitecture().problems, []);
});

test("forbidden directions, unresolved imports, server cycles and unchecked shared modules are reported", (t) => {
  const root = tree(t, {
    "apps/web/src/view.jsx": 'import { a } from "../../server/a.js";\nimport "./missing.css";\n',
    "apps/server/a.js": 'import { b } from "./b.js";\nexport const a = 1;\n',
    "apps/server/b.js": 'export { a } from "./a.js";\nexport const b = 2;\n',
    "apps/server/text.js": 'import EN from "../web/src/locales/en.json" with { type: "json" };\n',
    "apps/web/src/locales/en.json": "{}",
    "packages/shared/x.js": 'import { a } from "../../apps/server/a.js";\n',
    "packages/shared/y.js": "// @ts-check\nexport const y = 1;\n",
    "packages/shared/z.js": "// SPDX-License-Identifier: AGPL-3.0-only\n// @ts-check\nexport const z = 1;\n",
    "packages/shared/w.js": "// SPDX-License-Identifier: AGPL-3.0-only\nexport const w = 1; // @ts-check\n",
    "apps/server/a.test.js": 'import "../web/src/view.jsx";\n',
  });
  const { problems } = checkArchitecture(root);
  assert.equal(problems.length, 6, problems.join("\n"));
  assert.ok(problems.some((line) => line.startsWith("apps/web/src/view.jsx: imports apps/server/a.js (web -> server)")));
  assert.ok(problems.some((line) => line.startsWith('apps/web/src/view.jsx: import "./missing.css" does not resolve')));
  assert.ok(problems.some((line) => line.startsWith("packages/shared/x.js: imports apps/server/a.js (shared -> server)")));
  assert.ok(problems.includes("packages/shared/x.js: packages/shared modules start with // @ts-check"));
  assert.ok(problems.includes("packages/shared/w.js: packages/shared modules start with // @ts-check"));
  assert.ok(problems.includes("import cycle in apps/server: apps/server/a.js -> apps/server/b.js"));
});
