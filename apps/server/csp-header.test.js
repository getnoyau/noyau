// SPDX-License-Identifier: AGPL-3.0-only
// The app's CSP keeps network calls on its own origin ('self' covers ws/wss to the same host): injected code cannot send data elsewhere.
import assert from "node:assert/strict";
import test from "node:test";
import { startServer } from "./test-support/real-server.js";

test("CSP: connect-src is limited to the app's own origin", { timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const response = await server.anyone("")("GET", "/api/auth/session");
  const csp = response.headers["content-security-policy"] || "";
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp, /\bwss?:/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /frame-ancestors 'none'/);
});
