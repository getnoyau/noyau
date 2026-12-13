// SPDX-License-Identifier: AGPL-3.0-only
// Deleting one's own account (App Store 5.1.1(v)), against the real server on an isolated port and folder.
import assert from "node:assert/strict";
import test from "node:test";
import { hasTmux, startServer } from "./test-support/real-server.js";

test("a member deletes their own account with their password; the main account cannot", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, kim, sam } = await startServer(t);
  const primary = await alex("DELETE", "/api/auth/account", { json: { password: "x" } });
  assert.ok([403, 409].includes(primary.status), `main account refused (${primary.status})`);

  const wrong = await kim("DELETE", "/api/auth/account", { json: { password: "pas-le-bon" } });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.data.code, "invalid-password");
  assert.equal((await kim("GET", "/api/projects")).status, 200, "a wrong password changes nothing");

  const done = await kim("DELETE", "/api/auth/account", { json: { password: "motdepasse-test-1" } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal((await kim("GET", "/api/projects")).status, 401, "sessions closed");
  const ids = (await alex("GET", "/api/profiles")).data.profiles.map((profile) => profile.id);
  assert.ok(!ids.includes("kim") && ids.includes("sam"), "only Kim is gone");
  assert.equal((await sam("GET", "/api/projects")).status, 200);
});

test("a removed account's id is never given to a new account, and other administrators cannot open the primary one", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, sam } = await startServer(t);
  assert.equal((await alex("DELETE", "/api/admin/users/kim")).status, 200);
  const again = await alex("POST", "/api/admin/users", { json: { name: "Kim", email: "other@example.test" } });
  assert.equal(again.status, 201, JSON.stringify(again.data));
  assert.notEqual(again.data.user.id, "kim");
  const twins = await Promise.all([1, 2].map(() => alex("POST", "/api/admin/users", { json: { name: "Twin" } })));
  assert.notEqual(twins[0].data.user.id, twins[1].data.user.id);

  assert.equal((await alex("PATCH", "/api/admin/users/sam", { json: { role: "admin" } })).status, 200);
  assert.equal((await sam("POST", "/api/admin/users/alex/reset-link")).status, 403);
  assert.equal((await sam("POST", "/api/admin/users/alex/invitation")).status, 403);
  assert.equal((await sam("PATCH", "/api/admin/users/alex", { json: { email: "sam@example.test" } })).status, 403);
  const own = await sam("POST", "/api/admin/users/sam/password", { json: { password: "nouveau-secret-42" } });
  assert.equal(own.status, 403);
  assert.equal(own.data.code, "current-password-required");
});
