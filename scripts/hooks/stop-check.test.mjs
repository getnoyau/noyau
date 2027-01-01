// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { versionProblems, targetedTests } from "./stop-check.mjs";

test("version: a branch carries a fragment and leaves the version alone; a release bumps both files", () => {
  const same = { baseVersion: "0.313.1", version: "0.313.1", lockVersions: ["0.313.1", "0.313.1"] };
  const fragment = (value) => [{ file: "changelog.d/x.json", text: JSON.stringify(value) }];
  assert.deepEqual(versionProblems({ ...same, fragments: fragment({ kind: "patch", en: "Faster." }) }), []);
  assert.match(versionProblems(same)[0], /no changelog fragment/);
  assert.match(versionProblems({ ...same, fragments: fragment({ kind: "huge", en: "Faster." }) })[0], /changelog\.d\/x\.json: kind must be/);
  assert.deepEqual(versionProblems({ baseVersion: "0.313.1", version: "0.314.0", lockVersions: ["0.314.0", "0.314.0"] }), []);
  assert.match(versionProblems({ baseVersion: "0.313.10", version: "0.313.9", lockVersions: ["0.313.9", "0.313.9"] })[0], /below origin\/main's 0\.313\.10/);
  assert.match(versionProblems({ baseVersion: "0.313.1", version: "0.313.2", lockVersions: ["0.313.2", "0.313.1"] })[0], /package-lock\.json says 0\.313\.2 \/ 0\.313\.1/);
});

test("targeted tests: changed tests, sibling tests, tests importing the file, changelog test on a bump; never e2e specs or journeys", () => {
  const present = new Set(["apps/server/a.test.js", "test/b.test.js", "test/changelog.test.js", "scripts/c.test.mjs", "test/imports-d.test.js"]);
  const exists = (file) => present.has(file);
  const mentioning = (file) => file === "apps/server/d.js" ? ["test/imports-d.test.js"] : [];
  const files = ["apps/server/a.js", "apps/server/b.js", "scripts/c.mjs", "apps/server/d.js", "e2e/x.spec.mjs", "test/journey/y.js", "README.md", "package.json", "test/gone.test.js"];
  assert.deepEqual(targetedTests(files, { exists, mentioning }), ["apps/server/a.test.js", "test/b.test.js", "scripts/c.test.mjs", "test/imports-d.test.js", "test/changelog.test.js"]);
  assert.deepEqual(targetedTests(["docs/x.md"], { exists, mentioning }), []);
});
