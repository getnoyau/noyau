// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { addressWithoutClosedProject, knownProjectId, projectFromAddress } from "./project-address.js";

test("project address: only the projects view names a project page", () => {
  assert.equal(projectFromAddress("?view=projects&project=atlas"), "atlas");
  assert.equal(projectFromAddress("?project=a%20b&view=projects"), "a b");
  assert.equal(projectFromAddress("?view=projects"), null);
  assert.equal(projectFromAddress("?view=projects&project="), null);
  // The map and the playbooks use the same parameter for their own target.
  assert.equal(projectFromAddress("?view=map&project=atlas"), null);
  assert.equal(projectFromAddress(""), null);
});

test("project address: kept while its project is open, dropped once it is closed or replaced", () => {
  const href = "https://noyau.test/app/?view=projects&project=atlas&profile=alex#top";
  assert.equal(addressWithoutClosedProject(href, { view: "projects", projectId: "atlas" }), null);
  const closed = "/app/?view=projects&profile=alex#top";
  assert.equal(addressWithoutClosedProject(href, { view: "projects", projectId: null }), closed);
  assert.equal(addressWithoutClosedProject(href, { view: "projects", projectId: "helix" }), closed);
  assert.equal(addressWithoutClosedProject(href, { view: "todos", projectId: "atlas" }), closed);
});

test("project address: the target of another view is left alone", () => {
  for (const search of ["?view=map&project=atlas", "?view=playbooks&run=r1&project=atlas", "?view=projects", ""])
    assert.equal(addressWithoutClosedProject(`https://noyau.test/${search}`, { view: "dashboard", projectId: null }), null);
});

test("project address: an unknown project falls back to the list", () => {
  const projects = [{ id: "atlas" }, { id: "helix" }];
  assert.equal(knownProjectId(projects, "helix"), "helix");
  assert.equal(knownProjectId(projects, "gone"), null);
  assert.equal(knownProjectId([], "helix"), null);
  assert.equal(knownProjectId(projects, null), null);
});
