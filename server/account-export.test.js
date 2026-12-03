// SPDX-License-Identifier: AGPL-3.0-only
// "Export my data": only what the person can already read, never a credential.
import assert from "node:assert/strict";
import test from "node:test";
import { buildAccountExport, withoutSecrets } from "./account-export.js";
import { ATLAS, ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

test("export : aucun secret, une source en échec n'empêche pas les autres", async () => {
  assert.deepEqual(withoutSecrets({ profile: { id: "sam", passwordHash: "x", Token: "y" }, list: [{ name: "a", secret: "z" }] }), { profile: { id: "sam" }, list: [{ name: "a" }] });
  const exported = await buildAccountExport(async (method, path) => { if (path === "/api/notes") throw new Error("boom"); return { path, token: "nyt_x" }; }, { now: new Date("2026-12-02T10:00:00Z") });
  assert.equal(exported.exportedAt, "2026-12-02T10:00:00.000Z");
  assert.deepEqual(exported.data.notes, { unavailable: "boom" });
  assert.deepEqual(exported.data.profile, { path: "/api/auth/session" });
});

test("export sur le vrai serveur : ses propres données, rien d'un autre profil", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { sam, kim, anyone } = await startServer(t);
  const response = await sam("GET", "/api/auth/account/export");
  assert.equal(response.status, 200);
  assert.match(response.headers["content-disposition"], /attachment; filename="noyau-export-\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(response.headers["cache-control"], "no-store");
  const { data } = response.data;
  assert.equal(data.profile.profile.name, "Sam");
  const projectIds = data.projects.projects.map((project) => project.id);
  assert.ok(projectIds.includes(ATLAS) && !projectIds.includes(ORBIT));
  const text = JSON.stringify(response.data);
  assert.equal(text.includes("Agent perso"), false, "Alex's private agent stays out");
  assert.doesNotMatch(text, /"(token|passwordHash|passwordSalt|secret)"/);
  assert.equal((await kim("GET", "/api/auth/account/export")).data.data.profile.profile.name, "Kim");
  assert.equal((await anyone("")("GET", "/api/auth/account/export")).status, 401);
});
