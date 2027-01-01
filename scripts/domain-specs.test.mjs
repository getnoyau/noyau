// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AREAS, domainSpecs } from "./domain-specs.mjs";

const spec = (name) => `e2e/${name}.spec.mjs`;
const sourcesOf = (names, texts = {}) => new Map(names.map((name) => [spec(name), texts[name] || ""]));
const named = (files, sources, hasFile) => domainSpecs(files, { sources, hasFile }).specs.map((file) => file.slice(4, -9));

test("screen control brings the specs that guard it under another name, and its own", () => {
  const sources = sourcesOf(["comment-account-lease", "comment-log", "comment-own-answers", "home-empty", "screen-control-live", "screen-control", "useful-comments"]);
  assert.deepEqual(named(["apps/server/screen-control/tidy.js"], sources), ["comment-account-lease", "comment-log", "comment-own-answers", "screen-control-live", "screen-control", "useful-comments"]);
});

test("a file brings the specs that bear its name or its folder's, import it, or are it; common names bring nothing", () => {
  const sources = sourcesOf(["skills-manager", "session-changes", "stop-agent", "missions", "permission-exact"], { "permission-exact": 'import { ask } from "./helpers/ask.mjs";' });
  const hasFile = (file) => file === "e2e/helpers/ask.mjs";
  assert.deepEqual(named(["apps/web/src/skills-manager.jsx"], sources), ["skills-manager"]);
  assert.deepEqual(named(["apps/web/src/missions/board.jsx"], sources), ["missions"]);
  assert.deepEqual(named(["e2e/helpers/ask.mjs", "e2e/stop-agent.spec.mjs"], sources, hasFile), ["permission-exact", "stop-agent"]);
  assert.deepEqual(domainSpecs(["apps/server/session.js", "docs/a.md", "apps/server/skills-manager.test.js"], { sources }), { specs: [], unknown: ["apps/server/session.js"] });
});

test("a helper that many specs import belongs to no area", () => {
  const names = Array.from({ length: 13 }, (_, index) => `spec${index}`);
  const sources = sourcesOf(names, Object.fromEntries(names.map((name) => [name, 'import "./isolated.mjs";'])));
  assert.deepEqual(domainSpecs(["e2e/isolated.mjs"], { sources, hasFile: (file) => file === "e2e/isolated.mjs" }), { specs: [], unknown: ["e2e/isolated.mjs"] });
});

test("every declared spec exists", () => {
  for (const name of AREAS.flatMap(({ specs }) => specs)) assert.ok(fs.existsSync(path.join(import.meta.dirname, "..", spec(name))), name);
});
