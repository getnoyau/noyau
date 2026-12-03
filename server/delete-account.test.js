// SPDX-License-Identifier: AGPL-3.0-only
// Suppression de son propre compte (App Store 5.1.1(v)), contre le vrai serveur sur un port et un dossier isolés.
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
