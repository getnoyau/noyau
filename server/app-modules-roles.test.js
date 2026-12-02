// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyModuleRoles, sanitizeModuleRoles } from "./app-modules.js";

test("modules par rôle : réservé aux admins masqué pour les membres seulement", () => {
  const modules = { projects: true, todos: true, notes: true, calendar: false };
  const roles = sanitizeModuleRoles({ notes: "admins", todos: "members", calendar: "admins", projects: "n'importe" });
  assert.deepEqual(roles, { notes: "admins" });
  assert.equal(applyModuleRoles(modules, roles, false).notes, false);
  assert.equal(applyModuleRoles(modules, roles, false).todos, true);
  assert.equal(applyModuleRoles(modules, roles, true).notes, true);
  assert.deepEqual(sanitizeModuleRoles({ notes: "members" }, roles), {});
});
