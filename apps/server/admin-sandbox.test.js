// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { hostExposed } from "./admin-routes.js";
import { startServer } from "./test-support/real-server.js";

test("hostExposed: only an active member with Agents or Terminal acts on the machine", () => {
  assert.equal(hostExposed({ role: "user", grants: { agents: true } }), true);
  assert.equal(hostExposed({ role: "user", grants: { agents: false, terminal: false, vault: true } }), false);
  assert.equal(hostExposed({ role: "admin", grants: { agents: true } }), false);
  assert.equal(hostExposed({ role: "user", disabled: true, grants: { agents: true } }), false);
  assert.equal(hostExposed({ role: "user", pending: true, grants: { agents: true } }), false);
});

test("without bwrap: enabling a member with Agents requires confirmUnsandboxed, logged; the admin is warned", async (t) => {
  const { alex } = await startServer(t, { env: { NOYAU_SANDBOX: "0" } });
  assert.equal((await alex("GET", "/api/admin/settings")).data.sandbox, false);

  const created = await alex("POST", "/api/admin/users", { json: { name: "Lou", grants: { agents: true } } });
  assert.equal(created.status, 409);
  assert.equal(created.data.code, "sandbox-missing");
  assert.match(created.data.error, /bwrap/);
  // No execution right: nothing to confirm.
  const plain = await alex("POST", "/api/admin/users", { json: { name: "Lou" } });
  assert.equal(plain.status, 201);
  const id = plain.data.user.id;

  const grant = await alex("PATCH", `/api/admin/users/${id}`, { json: { grants: { agents: true } } });
  assert.equal(grant.status, 409);
  assert.equal(grant.data.code, "sandbox-missing");
  const terminal = await alex("PATCH", `/api/admin/users/${id}`, { json: { grants: { terminal: true } } });
  assert.equal(terminal.status, 409);
  const confirmed = await alex("PATCH", `/api/admin/users/${id}`, { json: { grants: { agents: true }, confirmUnsandboxed: true } });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.user.grants.agents, true);
  // Already exposed: another setting goes through without a new confirmation.
  assert.equal((await alex("PATCH", `/api/admin/users/${id}`, { json: { grants: { vault: true } } })).status, 200);

  // Disabled then re-enabled: re-enabling asks for confirmation again.
  assert.equal((await alex("PATCH", `/api/admin/users/${id}`, { json: { disabled: true } })).status, 200);
  assert.equal((await alex("PATCH", `/api/admin/users/${id}`, { json: { disabled: false } })).status, 409);
  assert.equal((await alex("PATCH", `/api/admin/users/${id}`, { json: { disabled: false, confirmUnsandboxed: true } })).status, 200);
  // Admin -> member with Agents: same.
  const promoted = await alex("POST", "/api/admin/users", { json: { name: "Max", role: "admin", grants: { agents: true } } });
  assert.equal((await alex("PATCH", `/api/admin/users/${promoted.data.user.id}`, { json: { role: "user" } })).status, 409);

  const audit = await alex("GET", "/api/admin/audit?limit=50");
  const entries = audit.data.entries.filter((entry) => entry.action === "user.unsandboxed" && entry.targetId === id);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0].details.grants, ["agents"]);
});

test("with bwrap (auto): no confirmation asked", async (t) => {
  const { alex } = await startServer(t);
  const sandbox = (await alex("GET", "/api/admin/settings")).data.sandbox;
  if (!sandbox) return t.skip("bwrap absent sur cette machine");
  const created = await alex("POST", "/api/admin/users", { json: { name: "Lou", grants: { agents: true } } });
  assert.equal(created.status, 201);
});
