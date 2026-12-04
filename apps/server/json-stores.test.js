// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentArchiveService } from "./agent-archive-service.js";
import { BoardService } from "./board-service.js";
import { TodoSeenService } from "./todo-seen-service.js";
import { ProjectChatService } from "./project-chat.js";
import { SessionStore } from "./session-store.js";

const quiet = (t) => { const warn = console.warn; console.warn = () => {}; t.after(() => { console.warn = warn; }); };

async function damaged(t, name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "json-stores-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  await fs.writeFile(file, "{ half a file");
  return { dir, file };
}

const asideCopies = async (dir, name) => (await fs.readdir(dir)).filter((entry) => entry.startsWith(`${name}.corrupt-`));

// A store that reads a damaged file as empty must not overwrite it on its next write: the original is kept aside.
for (const [label, name, make, change] of [
  ["agent archives", "archives.json", (file) => new AgentArchiveService({ file }), async (service) => service.write([...(await service.read()), { id: "a1" }])],
  ["boards", "boards.json", (file) => new BoardService({ file }), async (service) => service.write({ ...(await service.read()), p: [] })],
  ["seen tasks", "seen.json", (file) => new TodoSeenService({ file }), async (service) => service.write({ ...(await service.read()), p: 1 })],
]) {
  test(`${label}: a damaged file is set aside, then the store keeps working`, async (t) => {
    quiet(t);
    const { dir, file } = await damaged(t, name);
    const service = make(file);
    await change(service);
    const [aside] = await asideCopies(dir, name);
    assert.ok(aside, "damaged file kept");
    assert.equal(await fs.readFile(path.join(dir, aside), "utf8"), "{ half a file");
    JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual((await fs.readdir(dir)).filter((entry) => entry.endsWith(".tmp")), []);
  });
}

test("project chat: a damaged history is set aside, not overwritten by the next message", async (t) => {
  quiet(t);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "json-stores-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = new ProjectChatService({ dir, llm: null });
  await fs.writeFile(service.file("p1"), "[oops");
  assert.deepEqual(await service.load("p1"), []);
  await service.save("p1", [{ role: "user", text: "hi" }]);
  assert.equal((await asideCopies(dir, path.basename(service.file("p1")))).length, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(service.file("p1"), "utf8")).messages, [{ role: "user", text: "hi" }]);
});

test("session store: concurrent stores on one file never share a temporary file", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "json-stores-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "sessions.json");
  const one = new SessionStore(file), two = new SessionStore(file);
  await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 ? one : two).set(`s${index}`, { index })));
  JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual((await fs.readdir(dir)).filter((entry) => entry.endsWith(".tmp")), []);
});
