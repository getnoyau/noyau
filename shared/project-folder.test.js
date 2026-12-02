// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { folderName, projectFolder } from "./project-folder.js";

test("nom de dossier sans accents ni espaces", () => {
  assert.equal(folderName("Café Été 2026 !"), "cafe-ete-2026");
  assert.equal(folderName("  "), "");
});

test("dossier choisi gardé, sinon dossier automatique dans le dossier projets", () => {
  assert.deepEqual(projectFolder({ name: "Atlas", rootPath: "/srv/atlas" }, "/home/a/projects"), { path: "/srv/atlas", automatic: false });
  assert.deepEqual(projectFolder({ name: "Orbit Web" }, "/home/a/projects/"), { path: "/home/a/projects/orbit-web", automatic: true });
  assert.deepEqual(projectFolder({ name: "" }, null), { path: "~/projects/…", automatic: true });
});
