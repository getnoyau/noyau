// SPDX-License-Identifier: AGPL-3.0-only
// A short master key must not sign what members hold (cookies, nya_ agent tokens), and bearer guesses at it are throttled.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { createSessionToken, loadSigningSecret } from "./security.js";
import { startServer } from "./test-support/real-server.js";

const SHORT = "court-01";

test("loadSigningSecret keeps a long master key and gives a short one a separate persistent random key", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "signing-key");
  const strong = "x".repeat(43);
  assert.equal(await loadSigningSecret(file, strong), strong);
  const first = await loadSigningSecret(file, SHORT);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await loadSigningSecret(file, SHORT), first);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test("short master key: tokens signed with it are refused, and repeated bearer guesses are throttled", { timeout: 120_000 }, async (t) => {
  const server = await startServer(t, { prepare: ({ data }) => fs.writeFile(path.join(data, "access-token"), `${SHORT}\n`, { mode: 0o600 }) });
  assert.equal(server.master, SHORT);
  assert.equal((await server.kim("GET", "/api/auth/session")).status, 200, "a normal login still works");

  const forgedSession = createSessionToken({ profileId: "alex", issuedAt: Date.now() }, SHORT);
  assert.equal((await server.anyone(forgedSession)("GET", "/api/profiles")).status, 401);
  assert.equal((await server.anyone(agentToken(SHORT, "alex-agent"))("GET", "/api/projects")).status, 401);

  const guess = server.anyone("pas-la-cle");
  for (let i = 0; i < 20; i += 1) assert.equal((await guess("GET", "/api/profiles")).status, 401);
  assert.equal((await server.anyone(SHORT)("GET", "/api/profiles")).status, 401, "the right key is refused once the address is throttled");
});
