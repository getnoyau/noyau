// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readFileDeliveries, readRelayedFiles, recordFileDelivery } from "../apps/server/file-deliveries.js";

test("keeps the latest delivery of each existing file and hides other projects", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "deliveries-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [projectId, name] of [["a", "one.pdf"], ["b", "two.pdf"]]) {
    await fs.mkdir(path.join(dir, "project-files", projectId), { recursive: true });
    await fs.writeFile(path.join(dir, "project-files", projectId, name), "x");
  }
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "one.pdf", at: "2026-01-01T00:00:00.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "gone.pdf", at: "2026-01-01T00:00:01.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "b", name: "two.pdf", at: "2026-01-01T00:00:02.000Z" });
  await recordFileDelivery(dir, "agent-1", { projectId: "a", name: "one.pdf", at: "2026-01-01T00:00:03.000Z" });
  assert.deepEqual((await readFileDeliveries(dir, "agent-1")).map((entry) => [entry.name, entry.at.slice(-6)]), [["two.pdf", "2.000Z"], ["one.pdf", "3.000Z"]]);
  assert.deepEqual((await readFileDeliveries(dir, "agent-1", { allowProject: (id) => id === "a" })).map((entry) => entry.name), ["one.pdf"]);
  assert.deepEqual(await readFileDeliveries(dir, "../evil"), []);
  assert.deepEqual(await readFileDeliveries(dir, "unknown"), []);
});

const FOUNDER_AT = "2026-12-16T16:47:53.431Z";
const PEER_AT = "2026-12-16T16:49:08.642Z";
const REPLY_AT = "2026-12-16T16:49:19.539Z";
const thread = (text, replyAt = REPLY_AT) => [
  { direction: "in", kind: "founder", text: "Make the video", at: FOUNDER_AT },
  { direction: "in", kind: "agent", from: "Motion", text: "Done", at: PEER_AT },
  { direction: "out", kind: "reply", text, at: replyAt, final: true },
];
async function projectFiles(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relayed-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [projectId, name, at] of files) {
    const target = path.join(dir, "project-files", projectId, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "x");
    await fs.utimes(target, new Date(at), new Date(at));
  }
  return dir;
}

test("a reply passes on the fresh files another agent deposited, even before that agent's message", async (t) => {
  const dir = await projectFiles(t, [["a", "voty.mp4", "2026-12-16T16:48:58.832Z"], ["a", "unnamed.mp4", "2026-12-16T16:48:58.832Z"], ["hidden", "secret.pdf", "2026-12-16T16:48:58.832Z"]]);
  const messages = thread("Files: **voty.mp4**, secret.pdf.");
  const relayed = await readRelayedFiles(dir, { messages, projectIds: ["a"] });
  assert.deepEqual(relayed, [{ projectId: "a", name: "voty.mp4", size: 1, extension: ".mp4", at: "2026-12-16T16:48:58.832Z", replyAt: REPLY_AT }]);
});
