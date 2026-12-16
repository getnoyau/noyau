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

test("a file older than the founder's message is only mentioned", async (t) => {
  const dir = await projectFiles(t, [["a", "voty.mp4", "2026-12-16T16:40:00.000Z"]]);
  assert.deepEqual(await readRelayedFiles(dir, { messages: thread("voty.mp4"), projectIds: ["a"] }), []);
});

test("a file deposited after the reply waits for a reply that names it", async (t) => {
  const dir = await projectFiles(t, [["a", "voty.mp4", "2026-12-16T16:50:00.000Z"]]);
  const messages = thread("voty.mp4 is coming");
  assert.deepEqual(await readRelayedFiles(dir, { messages, projectIds: ["a"] }), []);
  const later = "2026-12-16T16:51:00.000Z";
  const note = { direction: "out", text: "voty.mp4", at: "2026-12-16T16:50:30.000Z", final: false };
  const relayed = await readRelayedFiles(dir, { messages: [...messages, note, { direction: "out", text: "Here is voty.mp4", at: later, final: true }, { direction: "out", text: "voty.mp4 again", at: "2026-12-16T16:52:00.000Z", final: true }], projectIds: ["a"] });
  assert.deepEqual(relayed.map((file) => file.replyAt), [later]);
});

test("a relayed file matches a reply truncated to the same second", async (t) => {
  const dir = await projectFiles(t, [["a", "voty.mp4", "2026-12-16T16:49:19.686Z"]]);
  const read = (replyAt) => readRelayedFiles(dir, { messages: thread("voty.mp4", replyAt), projectIds: ["a"] });
  assert.equal((await read("2026-12-16T16:49:19Z")).length, 1);
  assert.equal((await read("2026-12-16T16:49:19.200Z")).length, 0);
});

test("an agent's own deposit is not relayed again, unless another agent replaced it since", async (t) => {
  const dir = await projectFiles(t, [["a", "voty.mp4", "2026-12-16T16:49:00.000Z"]]);
  const read = (at) => readRelayedFiles(dir, { messages: thread("voty.mp4"), projectIds: ["a"], own: [{ projectId: "a", name: "voty.mp4", at }] });
  assert.equal((await read("2026-12-16T16:49:00.010Z")).length, 0);
  assert.equal((await read("2026-12-15T10:00:00.000Z")).length, 1);
});

test("only the exact file name counts, and the session's project wins a tie", async (t) => {
  const at = "2026-12-16T16:48:58.832Z";
  const dir = await projectFiles(t, [["b", "report.pdf", at], ["a", "report.pdf", at], ["a", "README", at]]);
  const read = (text) => readRelayedFiles(dir, { messages: thread(text), projectIds: ["a", "b"] });
  assert.deepEqual(await read("final-report.pdf, report.pdf.zip, Report.PDF, README"), []);
  assert.deepEqual((await read("See `report.pdf`.")).map((file) => file.projectId), ["a"]);
});
