// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isSiteInput, pickSpecs } from "./merge-gate.mjs";

const all = ["e2e/agents.spec.mjs", "e2e/site.spec.mjs", "e2e/vault.spec.mjs"];
const app = ["e2e/agents.spec.mjs", "e2e/vault.spec.mjs"];
const pick = (changed, isSiteChanged = false) => pickSpecs({ changed, all, isSiteChanged });

test("specs: every one for every version, the site's only when it can change, none for documents alone", () => {
  assert.deepEqual(pick(["apps/server/notes.js"]), app);
  assert.deepEqual(pick(["docs/notes.md", "apps/server/notes.js"]), app);
  assert.deepEqual(pick(["apps/site/home.mjs"], true), [...app, "e2e/site.spec.mjs"]);
  assert.deepEqual(pick(["docs/notes.md", "changelog.d/notes.json"]), []);
  assert.deepEqual(pick(["docs/notes.md"], true), ["e2e/site.spec.mjs"]);
  // Nothing known of the change is a doubt: all of them.
  assert.deepEqual(pick([]), app);
});

test("site: a document counts only when the site publishes it, a version never", () => {
  const manifest = 'page("backup")';
  assert.equal(isSiteInput("docs/backup.md", manifest), true);
  assert.equal(isSiteInput("docs/private.md", manifest), false);
  assert.equal(isSiteInput("apps/site/changelog.mjs", manifest), false);
  assert.equal(isSiteInput("scripts/build-site.mjs", manifest), true);
});
