// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionStore } from "../session-store.js";
import { closeServer, onTeardown, removeTempDir, stopChild } from "./teardown.js";

test("teardown steps run last registered first, all of them even when one fails", async () => {
  const hooks = [];
  const fake = { after: (hook) => hooks.push(hook) };
  const ran = [];
  onTeardown(fake, () => { ran.push("folder"); });
  onTeardown(fake, async () => { ran.push("server"); throw new Error("server failed"); });
  onTeardown(fake, () => { ran.push("stream"); });
  assert.equal(hooks.length, 1);
  await assert.rejects(hooks[0](), /server failed/);
  assert.deepEqual(ran, ["stream", "server", "folder"]);
});

test("a server with an open connection closes, a child is gone, and a write nobody awaited does not bring the folder back", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-teardown-"));
  const server = http.createServer(() => { /* never answers */ }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const request = http.get({ host: "127.0.0.1", port: server.address().port });
  const dropped = once(request, "error");
  await once(server, "request");
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  await once(child, "spawn");
  void new SessionStore(path.join(dir, "nested", "store.json")).set("a", { value: 1 });

  await closeServer(server);
  await dropped;
  await stopChild(child);
  await removeTempDir(dir);
  assert.equal(server.listening, false);
  assert.ok(child.signalCode);
  await assert.rejects(fs.stat(dir), { code: "ENOENT" });
});
