// SPDX-License-Identifier: AGPL-3.0-only
// The cached badge count must match the full task view after every kind of write (fictitious profiles only).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

test("cached unread badge stays exact across task writes and sharing", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, sam, dir } = await startServer(t);
  const badge = async (as) => {
    const first = await as("GET", "/api/todos/unread");
    const second = await as("GET", "/api/todos/unread");
    const full = await as("GET", "/api/todos");
    assert.equal(first.status, 200);
    assert.deepEqual(Object.keys(first.data), ["unread"], "badge payload carries the count only");
    assert.equal(second.data.unread, first.data.unread, "a cached answer matches the computed one");
    assert.equal(full.data.unread, first.data.unread, "badge equals the full view");
    return first.data.unread;
  };

  assert.equal(await badge(alex), 0, "first visit marks existing tasks as seen");
  assert.equal(await badge(sam), 0);

  const created = (await alex("POST", "/api/todos", { json: { text: "Agent task", authorKind: "agent", author: "Bot", projectId: ORBIT } })).data.todo;
  assert.ok(created?.id);
  assert.equal(await badge(alex), 1, "creation by an agent");

  assert.equal((await alex("POST", `/api/todos/${created.id}/comments`, { json: { text: "Agent note", authorKind: "agent" } })).status, 201);
  assert.equal(await badge(alex), 2, "agent comment");

  assert.equal((await alex("PATCH", `/api/todos/${created.id}`, { json: { status: "done" } })).status, 200);
  assert.equal(await badge(alex), 0, "closed tasks are not counted");
  assert.equal((await alex("PATCH", `/api/todos/${created.id}`, { json: { status: "todo" } })).status, 200);
  assert.equal(await badge(alex), 2, "reopening restores the count");

  assert.equal(await badge(sam), 0, "private project stays invisible");
  assert.equal((await alex("PATCH", `/api/projects/${ORBIT}`, { json: { sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } } })).status, 200);
  assert.equal(await badge(sam), 2, "sharing the project reveals its unread work");
  assert.equal((await alex("PATCH", `/api/projects/${ORBIT}`, { json: { sharing: { mode: "private", users: [] } } })).status, 200);
  assert.equal(await badge(sam), 0, "unsharing hides it again");

  assert.equal((await alex("DELETE", `/api/todos/${created.id}`)).status, 200);
  assert.equal(await badge(alex), 0, "deletion");

  // A hand edit in the vault, outside the API, must also invalidate the cache.
  const other = (await alex("POST", "/api/todos", { json: { text: "Second agent task", authorKind: "agent" } })).data.todo;
  assert.equal(await badge(alex), 1);
  const files = (await fs.readdir(dir, { recursive: true })).filter((name) => name.endsWith(".md")).map((name) => path.join(dir, name));
  const file = (await Promise.all(files.map(async (name) => ((await fs.readFile(name, "utf8")).includes("Second agent task") ? name : null)))).find(Boolean);
  assert.ok(file, `todo file found among ${files.join(", ")}`);
  const markdown = await fs.readFile(file, "utf8");
  const edited = markdown.split("\n").map((line) => (line.includes("Second agent task") ? line.replace("[ ]", "[x]").replace('"status":"todo"', '"status":"done"') : line)).join("\n");
  assert.notEqual(edited, markdown, `task line found for ${other.id}`);
  await fs.writeFile(file, edited);
  assert.equal(await badge(alex), 0, "external edit");
});
