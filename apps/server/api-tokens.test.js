// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ApiTokenService, apiTokenAllows } from "./api-tokens.js";

const profiles = { get: (id) => (["alex", "sam"].includes(id) ? { id } : null) };

async function service() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-api-tokens-"));
  const tokens = new ApiTokenService({ file: path.join(dir, "api-tokens.json"), profiles });
  await tokens.load();
  return { tokens, file: path.join(dir, "api-tokens.json") };
}

test("a created token authenticates as its own profile and stores only a hash", async () => {
  const { tokens, file } = await service();
  const created = await tokens.create("alex", { name: "Atlas desktop" });
  assert.match(created.token, /^nyk_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(tokens.authenticate(created.token), { tokenId: created.id, profileId: "alex", name: "Atlas desktop", scope: "agents" });
  assert.equal(JSON.stringify(tokens.list("alex")).includes("hash"), false);
  await tokens.queue;
  const stored = await fs.readFile(file, "utf8");
  assert.ok(!stored.includes(created.token.slice("nyk_".length + 17))); // the whole secret: it may itself contain "_"
});

test("malformed, forged and foreign tokens are refused", async () => {
  const { tokens } = await service();
  const created = await tokens.create("alex", { name: "MCP" });
  const forged = created.token.slice(0, -1) + (created.token.endsWith("A") ? "B" : "A");
  for (const candidate of [forged, "nyk_x", "", "Bearer abc", `nyk_${"0".repeat(16)}_${"a".repeat(43)}`, null]) {
    assert.equal(tokens.authenticate(candidate), null);
  }
});

test("API tokens cannot reach auth, admin, terminal, vault or finance routes, whatever the scope", () => {
  for (const url of ["/ws/terminal/abc", "/api/auth/session", "/API/Auth/api-tokens", "/api/setup", "/api/profiles/x", "/api//auth/session",
    "/api/%61uth/session", "/api/system/ssh-key", "/api/config/modules", "/api/finance/banking/connect", "/api/mobile/ws-ticket", "/api/claude-accounts",
    "/api/vault/names", "/api/finance", "/api/projects/p1/files/secret.txt", "/api/hooks/notify", "/api/todos/../auth/session", "/api/threads/x/../../auth/session",
    "/api/admin/../todos", "/api/admin/%2e%2e/todos", "/api/admin/./../todos", "/api/plugins/x/routes/%2E%2e/settings", "/api/notes/x%2fshare", "/api/notes/x%5cshare", "//host.test/api/todos"]) {
    for (const method of ["GET", "POST"]) assert.equal(apiTokenAllows({ method, url, scope: "full" }), false, `${method} ${url}`);
  }
});

test("tokens expire, carry a scope and reject unknown scopes or lifetimes", async () => {
  let now = Date.parse("2026-11-26T10:00:00Z");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-api-tokens-"));
  const tokens = new ApiTokenService({ file: path.join(dir, "t.json"), profiles, now: () => now });
  const short = await tokens.create("alex", { name: "CI", scope: "read", days: 30 });
  const forever = await tokens.create("alex", { name: "HUD", scope: "full", days: 0 });
  assert.equal(short.expiresAt, now + 30 * 86_400_000);
  assert.equal(forever.expiresAt, null);
  assert.equal(tokens.authenticate(short.token).scope, "read");
  now += 31 * 86_400_000;
  assert.equal(tokens.authenticate(short.token), null);
  assert.equal(tokens.authenticate(forever.token).scope, "full");
  assert.equal(tokens.list("alex").find((t) => t.id === short.id).expired, true);
  await assert.rejects(tokens.create("alex", { name: "x", scope: "root" }));
  await assert.rejects(tokens.create("alex", { name: "x", days: 7 }));
});
