// SPDX-License-Identifier: AGPL-3.0-only
// B2/B3: an own password change needs the current one, and strangers cannot lock a known device out by identifier.
import assert from "node:assert/strict";
import test from "node:test";
import { hasTmux, request, startServer } from "./test-support/real-server.js";

const deviceCookie = (response) => [].concat(response.headers["set-cookie"] || []).map((line) => line.split(";")[0]).find((pair) => pair.startsWith("noyau_device="));

test("own password change and identifier lockout", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port, sam } = await startServer(t);
  const login = (password, cookie) => request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password }, headers: cookie ? { cookie } : {} });

  const first = await login("motdepasse-test-1");
  assert.equal(first.status, 200);
  const known = deviceCookie(first);
  assert.ok(known, "a successful login remembers the device");
  assert.equal((await login("motdepasse-test-1", "noyau_device=forged.value")).status, 200);

  for (let i = 0; i < 5; i += 1) assert.equal((await login("mauvais-mot-de-passe")).status, 401);
  assert.equal((await login("motdepasse-test-1")).status, 429, "a stranger's failures lock the identifier for strangers");
  assert.equal((await login("motdepasse-test-1", known)).status, 200, "the known device still gets in");

  const missing = await sam("POST", "/api/profiles/sam/password", { json: { password: "nouveau-secret-42" } });
  assert.equal(missing.status, 403);
  assert.equal(missing.data.code, "current-password-required");
  assert.equal((await sam("PATCH", "/api/profiles/sam", { json: { password: "nouveau-secret-42", currentPassword: "faux-mot-de-passe" } })).status, 403);
  const changed = await sam("PATCH", "/api/profiles/sam", { json: { password: "nouveau-secret-42", currentPassword: "motdepasse-test-1" } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal((await login("nouveau-secret-42", known)).status, 429, "a new password also forgets the other devices");
});

test("parallel wrong passwords share one budget", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port, kim } = await startServer(t);
  const change = await Promise.all(Array.from({ length: 12 }, () => kim("POST", "/api/profiles/kim/password", { json: { password: "nouveau-secret-42", currentPassword: "faux-mot-de-passe" } })));
  assert.equal(change.filter((answer) => answer.status === 403).length, 5);
  assert.equal(change.filter((answer) => answer.status === 429).length, 7);
  const login = await Promise.all(Array.from({ length: 12 }, () => request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: "mauvais-mot-de-passe" } })));
  assert.equal(login.filter((answer) => answer.status === 401).length, 5);
  assert.equal(login.filter((answer) => answer.status === 429).length, 7);
});
