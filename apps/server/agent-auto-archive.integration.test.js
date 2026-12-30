// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ATLAS, hasTmux, startServer } from "./test-support/real-server.js";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/noyau-agent.mjs");
const DAY_MS = 24 * 60 * 60_000;
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
const WAIT_MS = 40_000;

async function until(read, what) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Not seen in time: ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
}

// The real server, with every source of the rules wired: a finished agent leaves, the others stay, a message brings it back.
test("a finished agent leaves the list by itself and comes back for a message", { skip: hasTmux ? false : "tmux is missing" }, async (t) => {
  const history = [{ direction: "in", text: "Fix the banner", at: daysAgo(4) }, { direction: "out", text: "The banner is fixed.", at: daysAgo(4) }];
  let cli;
  const server = await startServer(t, {
    env: { NOYAU_AUTO_ARCHIVE_MS: "1500", get CLAUDE_BIN() { return cli; } },
    prepare: async ({ dir, data }) => {
      cli = path.join(dir, "fake-claude");
      await fs.writeFile(cli, '#!/bin/sh\nprintf "\\342\\235\\257 \\n? for shortcuts\\n"\nexec cat\n', { mode: 0o700 });
      const asleep = { profileId: "alex", assistant: "claude", cwd: dir, projectId: ATLAS, autoRestore: true, createdAt: daysAgo(5), hibernatedAt: daysAgo(3), agentState: "available", agentStateUpdatedAt: daysAgo(4), conversationHistory: history, creatorId: "noyau-agent-lead" };
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify({
        "noyau-agent-done": { ...asleep, name: "Done" },
        "noyau-agent-draft": { ...asleep, name: "Draft" },
        "noyau-agent-mine": { ...asleep, name: "Mine", creatorId: null },
        "noyau-agent-liked": { ...asleep, name: "Liked", favorite: true },
      }));
      // A text typed on a device before the server started.
      await fs.writeFile(path.join(data, "unsent-drafts.json"), JSON.stringify({ alex: { "device-laptop": { agents: ["noyau-agent-draft"], atMs: Date.now() } } }));
    },
  });
  const names = async () => (await server.alex("GET", "/api/sessions")).data.sessions.map((session) => session.name).sort();
  // The archive is written just before the agent closes: seeing one does not mean the agent has left the list.
  const listBecomes = (expected) => until(async () => String(await names()) === String(expected), `only ${expected.join(", ")} in the list`);
  const archives = async () => (await server.alex("GET", "/api/agents/archives")).data.archives;

  const [archived] = await until(async () => { const list = await archives(); return list.length ? list : null; }, "the archive of the finished agent");
  assert.deepEqual([archived.name, archived.reason, archived.inactiveDays, archived.hasConversation], ["Done", "inactive", 1, true]);
  await listBecomes(["Draft", "Liked", "Mine"]);

  // The draft is gone: that one may leave too.
  assert.equal((await server.alex("PUT", "/api/agents/drafts", { json: { device: "device-laptop", agents: [] } })).status, 200);
  await until(async () => (await archives()).length === 2, "the archive of the agent without its draft");
  await listBecomes(["Liked", "Mine"]);

  // Off for the account before one comes back.
  assert.equal((await server.alex("PATCH", "/api/profiles/alex", { json: { agentAutoArchive: "off" } })).status, 200);
  const sent = await server.alex("POST", "/api/sessions/noyau-agent-done/message", { json: { text: "One more thing" }, timeoutMs: 30_000 });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.ok(sent.data.sessionId && sent.data.sessionId !== "noyau-agent-done");
  assert.deepEqual(await names(), ["Done", "Liked", "Mine"]);
  assert.deepEqual((await archives()).map((item) => item.name), ["Draft"]);

  // The command of agents closes through the same archive.
  const env = { PATH: process.env.PATH, HOME: server.dir, NOYAU_DATA_DIR: server.data, NOYAU_API_URL: `https://127.0.0.1:${server.port}`, NODE_TLS_REJECT_UNAUTHORIZED: "0", NOYAU_TOKEN: server.master };
  const stopped = await new Promise((resolve) => { execFile(process.execPath, [script, "stop", sent.data.sessionId], { env, cwd: server.dir }, (error, stdout, stderr) => resolve({ code: error?.code || 0, stdout, stderr })); });
  assert.equal(stopped.code, 0, stopped.stderr);
  assert.equal(JSON.parse(stopped.stdout).archived, true);
  const [closed] = await archives();
  assert.deepEqual([closed.name, closed.reason, closed.hasConversation], ["Done", "closed", true]);
  const refused = await server.alex("POST", `/api/sessions/${sent.data.sessionId}/message`, { json: { text: "Hello" } });
  assert.equal(refused.status, 404, "closed on purpose: it stays closed");
});
