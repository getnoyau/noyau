// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startServer, hasTmux } from "./test-support/real-server.js";
import { bwrapAvailable } from "./sandbox.js";

test("a member's Claude account: state scoped to their space, sign-in reserved to the agent owner", { skip: !hasTmux, timeout: 180_000 }, async (t) => {
  const { alex, sam, kim, data } = await startServer(t, { prepare: async ({ data, dir }) => {
    const sessions = JSON.parse(await fs.readFile(path.join(data, "sessions.json"), "utf8"));
    sessions["sam-claude"] = { profileId: "sam", name: "Rédaction", assistant: "claude", cwd: dir };
    sessions["sam-codex"] = { profileId: "sam", name: "Code", assistant: "codex", cwd: dir };
    await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
  } });
  assert.equal((await alex("GET", "/api/claude-accounts/mine")).data.sandboxed, false);
  const before = (await sam("GET", "/api/claude-accounts/mine")).data;
  if (bwrapAvailable()) {
    assert.deepEqual(before, { sandboxed: true, connected: false, agents: [{ id: "sam-claude", name: "Rédaction" }] });
    await fs.mkdir(path.join(data, "sandbox-homes", "sam", ".claude"), { recursive: true });
    await fs.writeFile(path.join(data, "sandbox-homes", "sam", ".claude", ".credentials.json"), "{}");
    assert.equal((await sam("GET", "/api/claude-accounts/mine")).data.connected, true);
    assert.equal((await kim("GET", "/api/claude-accounts/mine")).data.connected, false);
  }
  assert.equal((await kim("POST", "/api/sessions/sam-claude/claude-sign-in", { json: { action: "subscription" } })).status, 404);
  assert.equal((await alex("POST", "/api/sessions/sam-claude/claude-sign-in", { json: { action: "subscription" } })).status, 404);
  const stale = await sam("POST", "/api/sessions/sam-claude/claude-sign-in", { json: { action: "code", code: "abcdefgh12" } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, "The Claude sign-in step changed in the terminal. Check it and try again.");
});
