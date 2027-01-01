import assert from "node:assert/strict";
import test from "node:test";
import { connectionRoute, permissionInfo, validateManifest } from "./plugin-manifest.js";

const base = () => ({
  manifestVersion: 1, id: "atlas-timer", name: "Minuteur Atlas", version: "1.2.0", author: { name: "Alex" }, license: "MIT",
  noyau: ">=0.228.0 <1.0.0", permissions: ["notes:read"], server: "server.js",
  contributes: { tools: [{ name: "start_timer", description: "Démarre un minuteur." }], views: [{ id: "timer", title: "Minuteur" }] },
});

test("a complete manifest is accepted and cleaned", () => {
  const { ok, errors, manifest } = validateManifest(base());
  assert.deepEqual(errors, []);
  assert.ok(ok);
  assert.equal(manifest.availability, "admins");
  assert.equal(manifest.contributes.views[0].nav, "sidebar");
  assert.equal(manifest.contributes.views[0].kind, "blocks");
  assert.deepEqual(manifest.contributes.tools[0].inputSchema, { type: "object", properties: {} });
});

test("the noyau- prefix is reserved to built-ins", () => {
  const manifest = { ...base(), id: "noyau-timer" };
  assert.equal(validateManifest(manifest).ok, false);
  assert.equal(validateManifest(manifest, { bundled: true }).ok, true);
});

test("unknown permissions and network hosts", () => {
  assert.ok(validateManifest({ ...base(), permissions: ["disk:all"] }).errors.some((error) => error.includes("disk:all")));
  assert.ok(validateManifest({ ...base(), permissions: ["network:exa mple"] }).errors.some((error) => error.includes("network host")));
  assert.ok(validateManifest({ ...base(), permissions: ["network:api.example.org", "network:*.example.org"] }).ok);
  assert.equal(permissionInfo("network:*").risk, "critical");
  assert.equal(permissionInfo("nope"), null);
});

test("paths outside the plugin refused", () => {
  assert.equal(validateManifest({ ...base(), server: "../evil.js" }).ok, false);
  assert.equal(validateManifest({ ...base(), server: "/etc/x.js" }).ok, false);
  assert.equal(validateManifest({ ...base(), icon: "icon.exe" }).ok, false);
});

test("contributes.connections: a fixed POST or PUT route, one body field, secrets:account and a server", () => {
  const link = { id: "zernio", title: "Zernio", route: "PUT /connections/zernio", field: "key" };
  const check = (connections, extra = {}) => validateManifest({ ...base(), permissions: ["secrets:account"], contributes: { connections }, ...extra });
  const good = check([link]);
  assert.deepEqual([good.errors, good.warnings, good.manifest.contributes.connections], [[], [], [link]]);
  assert.deepEqual(connectionRoute(link), { method: "PUT", path: "/connections/zernio" });
  for (const route of ["GET /connections/zernio", "DELETE /connections/zernio", "PUT /connections/:id", "PUT /connections/../posts", "PUT connections", "PUT /a b", "PUT /", "", undefined]) {
    assert.ok(check([{ ...link, route }]).errors.some((error) => error.includes("connections[0].route")), String(route));
  }
  // create: an unknown service still installs, a malformed one does not.
  assert.deepEqual(check([{ ...link, create: "later-service" }]).manifest.contributes.connections[0].create, "later-service");
  for (const create of ["", "A b", 3, null]) assert.ok(check([{ ...link, create }]).errors.some((error) => error.includes("connections[0].create")), String(create));
  for (const field of ["", "a.b", "1key", undefined]) assert.ok(check([{ ...link, field }]).errors.some((error) => error.includes("connections[0].field")), String(field));
  assert.ok(check([link], { permissions: [] }).errors.some((error) => error.includes("secrets:account")));
  assert.ok(check([link], { server: undefined }).errors.some((error) => error.includes("server entry point")));
  assert.equal(check([link, link]).ok, false, "two services with the same id");
  assert.equal(check(Array.from({ length: 21 }, (_, index) => ({ ...link, id: `s${index}` }))).ok, false);
});

test("contributes.changes: two different fixed POST routes, and a server", () => {
  const change = { id: "accounts", title: "Accounts", plan: "POST /changes/accounts/plan", apply: "POST /changes/accounts" };
  const check = (changes, extra = {}) => validateManifest({ ...base(), contributes: { changes }, ...extra });
  assert.deepEqual([check([change]).errors, check([change]).warnings, check([change]).manifest.contributes.changes], [[], [], [change]]);
  for (const route of ["PUT /changes/accounts", "POST /changes/:id", "POST /a/../b", "POST /a/", "POST /a//b", "POST /", "", undefined]) assert.equal(check([{ ...change, apply: route }]).ok, false, String(route));
  assert.equal(check([{ ...change, plan: change.apply }]).ok, false);
  assert.equal(check([change], { server: undefined }).ok, false);
});
