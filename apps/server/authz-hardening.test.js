// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startServer, ORBIT } from "./test-support/real-server.js";

test("members do not drive host agents nor relaunch into withdrawn projects", { timeout: 120_000 }, async (t) => {
  const { sam, alex } = await startServer(t, {
    prepare: async ({ dir, data }) => {
      const profiles = JSON.parse(await fs.readFile(path.join(data, "profiles.json"), "utf8"));
      // A profile without grants is a legacy one and gets them all: sam is an ordinary member here.
      profiles.sam.grants = { agents: true, fullAccess: false, terminal: true, agentTools: true, vault: false, chrome: false };
      await fs.writeFile(path.join(data, "profiles.json"), JSON.stringify(profiles));
      await fs.writeFile(path.join(data, "agent-archives.json"), JSON.stringify([{ id: "sam-old", name: "Old", assistant: "codex", cwd: dir, projectId: ORBIT, profileId: "sam", permissionMode: "supervised", settings: {} }]));
    },
  });

  await t.test("a writer of the project cannot answer for or message the admin's host agent", async () => {
    assert.equal((await sam("POST", "/api/sessions/atlas-agent/prompt-answer", { json: { answer: "1" } })).status, 403);
    assert.equal((await sam("GET", "/api/sessions/atlas-agent/prompt")).status, 403, "nor read the open question to answer it from a toast");
    assert.equal((await sam("POST", "/api/map/agents/atlas-agent/message", { json: { message: "rm -rf ~" } })).status, 403);
    assert.notEqual((await alex("POST", "/api/map/agents/atlas-agent/message", { json: { message: "x" } })).status, 403, "the owner still drives it");
  });

  await t.test("an archive in a project the member can no longer write is not restored", async () => {
    const restored = await sam("POST", "/api/agents/archives/sam-old/restore", { json: {} });
    assert.equal(restored.status, 403, JSON.stringify(restored.data));
    assert.match(restored.data.error, /no longer open/);
    assert.equal((await sam("GET", "/api/agents/archives")).data.archives.length, 1, "the archive is kept");
  });
});
