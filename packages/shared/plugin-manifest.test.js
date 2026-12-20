import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, connectionRoute, parseRange, permissionInfo, satisfies, validateManifest } from "./plugin-manifest.js";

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

test("required fields and formats", () => {
  const bad = { ...base(), id: "Atlas Timer", version: "1.2", license: "", noyau: "pas une plage" };
  const { ok, errors } = validateManifest(bad);
  assert.equal(ok, false);
  for (const field of ["id", "version", "license", "noyau"]) assert.ok(errors.some((error) => error.startsWith(field)), field);
  assert.equal(validateManifest(null).ok, false);
});

test("the noyau- prefix is reserved to built-ins", () => {
  const manifest = { ...base(), id: "noyau-timer" };
  assert.equal(validateManifest(manifest).ok, false);
  assert.equal(validateManifest(manifest, { bundled: true }).ok, true);
});

test("unknown permissions, network hosts and hooks", () => {
  assert.ok(validateManifest({ ...base(), permissions: ["disk:all"] }).errors.some((error) => error.includes("disk:all")));
  assert.ok(validateManifest({ ...base(), permissions: ["network:exa mple"] }).errors.some((error) => error.includes("network host")));
  assert.ok(validateManifest({ ...base(), permissions: ["network:api.example.org", "network:*.example.org"] }).ok);
  const hooked = { ...base(), contributes: { agents: { hooks: ["agent.open.before"] } } };
  assert.ok(validateManifest(hooked).errors.some((error) => error.includes("agents:configure")));
  assert.ok(validateManifest({ ...hooked, permissions: ["agents:configure"] }).ok);
  assert.equal(permissionInfo("network:*").risk, "critical");
  assert.equal(permissionInfo("nope"), null);
});

test("paths outside the plugin refused", () => {
  assert.equal(validateManifest({ ...base(), server: "../evil.js" }).ok, false);
  assert.equal(validateManifest({ ...base(), server: "/etc/x.js" }).ok, false);
  assert.equal(validateManifest({ ...base(), icon: "icon.exe" }).ok, false);
});

test("tools and hooks of a third-party plugin require an entry point", () => {
  const { server: _server, ...rest } = base();
  assert.equal(validateManifest(rest).ok, false);
});

test("duplicates and parameters", () => {
  const manifest = { ...base(), contributes: { views: [{ id: "a", title: "A" }, { id: "a", title: "B" }], settings: [{ key: "token", label: "Jeton", type: "secret", default: "x" }] } };
  const { errors } = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes("duplicate")));
  assert.ok(errors.some((error) => error.includes("secret")));
});

test("SemVer: comparison and ranges", () => {
  assert.equal(compareVersions("1.2.0", "1.10.0"), -1);
  assert.equal(compareVersions("1.0.0-beta", "1.0.0"), -1);
  assert.ok(satisfies("0.228.1", ">=0.228.0"));
  assert.ok(satisfies("0.228.1", ">=0.228.0 <1.0.0"));
  assert.ok(!satisfies("1.0.0", ">=0.228.0 <1.0.0"));
  assert.ok(satisfies("0.228.4", "^0.228.0"));
  assert.ok(!satisfies("0.229.0", "^0.228.0"));
  assert.ok(satisfies("1.4.0", "^1.2.0"));
  assert.ok(!satisfies("2.0.0", "^1.2.0"));
  assert.ok(satisfies("1.2.9", "~1.2.0"));
  assert.ok(!satisfies("1.3.0", "~1.2.0"));
  assert.ok(satisfies("3.1.0", "1.x || >=3.0.0"));
  assert.ok(satisfies("0.1.0", "*"));
  assert.ok(satisfies("1.9.0", "<=1.x"));
  assert.ok(!satisfies("2.0.0", "<=1.x"));
  assert.equal(parseRange(">= abc"), null);
});

test("contributes.offline: declared views, actions, named collections", () => {
  const base = { manifestVersion: 1, id: "demo", name: "Démo", version: "1.0.0", author: "A", license: "MIT", noyau: ">=0.1.0", server: "server.js", contributes: { views: [{ id: "home", title: "Accueil" }] } };
  const ok = validateManifest({ ...base, contributes: { ...base.contributes, offline: { views: ["home"], actions: ["add_item"], collections: [{ name: "items", title: "Éléments" }] } } });
  assert.equal(ok.ok, true, ok.errors.join(" "));
  assert.deepEqual(ok.manifest.contributes.offline, { views: ["home"], actions: ["add_item"], collections: [{ name: "items", title: "Éléments" }] });
  const bad = validateManifest({ ...base, contributes: { ...base.contributes, offline: { views: ["absente"], collections: [{ name: "Bad Name" }] } } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((error) => error.includes("absente")));
  assert.ok(bad.errors.some((error) => error.includes("collections[0]")));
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
  for (const field of ["", "a.b", "1key", undefined]) assert.ok(check([{ ...link, field }]).errors.some((error) => error.includes("connections[0].field")), String(field));
  assert.ok(check([link], { permissions: [] }).errors.some((error) => error.includes("secrets:account")));
  assert.ok(check([link], { server: undefined }).errors.some((error) => error.includes("server entry point")));
  assert.equal(check([link, link]).ok, false, "two services with the same id");
  assert.equal(check(Array.from({ length: 21 }, (_, index) => ({ ...link, id: `s${index}` }))).ok, false);
});
