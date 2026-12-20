// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { availableFilters, filterPlugins, pluginTypes, sortPlugins, trustOf, withUpdates } from "../apps/web/src/plugins/catalog-model.js";

test("type chips come from the contributes counts, in a stable order", () => {
  assert.deepEqual(pluginTypes({ tools: 2, views: 1, settings: 3, slashCommands: 1, offline: 1 }), ["view", "command", "tool", "offline"]);
  assert.deepEqual(pluginTypes(undefined), []);
});

test("trust: built-in, signed registry install, anything else unverified", () => {
  assert.equal(trustOf({ kind: "bundled" }), "builtin");
  assert.equal(trustOf({ kind: "community", source: { kind: "registry" } }), "signed");
  assert.equal(trustOf({ catalog: true, signed: true }), "signed");
  assert.equal(trustOf({ kind: "community", source: { kind: "git" }, verified: false }), "unverified");
});

test("an update is shown only when the registry release targets the installed version", () => {
  const installed = [{ id: "a", version: "1.0.0" }, { id: "b", version: "2.0.0" }, { id: "c", version: "1.0.0" }];
  const registry = [{ id: "a", version: "1.1.0", installed: "1.0.0", update: true, compatible: true, versions: [{ version: "1.1.0" }] }, { id: "b", version: "2.0.0", installed: "2.0.0", update: false, versions: [] }];
  const [a, b, c] = withUpdates(installed, registry);
  assert.equal(a.update, "1.1.0");
  assert.deepEqual(a.versions, [{ version: "1.1.0" }]);
  assert.equal(b.update, undefined);
  assert.deepEqual(c.versions, []);
  assert.equal(withUpdates(installed, [{ ...registry[0], compatible: false }])[0].update, undefined, "a release this Noyau cannot run is not an update");
});

test("search matches name, id, description and categories; filters by type or category; sorts", () => {
  const plugins = [
    { id: "noyau-weather", name: "Weather", description: "Forecast", types: ["widget"], categories: ["home"], enabled: false, publishedAt: "2026-12-01T00:00:00Z" },
    { id: "noyau-budget", name: "Budget", description: "Spending", types: ["view", "widget"], categories: [], enabled: true, updatedAt: "2026-11-01T00:00:00Z" },
  ];
  assert.deepEqual(filterPlugins(plugins, { query: "forecast" }).map((plugin) => plugin.id), ["noyau-weather"]);
  assert.deepEqual(filterPlugins(plugins, { query: "noyau budget" }).map((plugin) => plugin.id), ["noyau-budget"]);
  assert.deepEqual(filterPlugins(plugins, { type: "view" }).map((plugin) => plugin.id), ["noyau-budget"]);
  assert.deepEqual(filterPlugins(plugins, { type: "home" }).map((plugin) => plugin.id), ["noyau-weather"]);
  assert.deepEqual(sortPlugins(plugins, "name").map((plugin) => plugin.name), ["Budget", "Weather"]);
  assert.deepEqual(sortPlugins(plugins, "recent").map((plugin) => plugin.name), ["Weather", "Budget"]);
  assert.deepEqual(sortPlugins(plugins, "enabled").map((plugin) => plugin.name), ["Budget", "Weather"]);
  assert.deepEqual(availableFilters(plugins), ["view", "widget"]);
  assert.deepEqual(availableFilters(plugins, "categories"), ["home"]);
});
