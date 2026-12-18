// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { closeServer, onTeardown, removeTempDir } from "./test-support/teardown.js";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "claude-statusline.sh");

function run(env, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/bash", [script], { env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(input);
  });
}

test("the bash status line relay posts once per session per interval, with the token in a header", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "statusline-"));
  onTeardown(t, () => removeTempDir(root));
  const received = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => { received.push({ url: request.url, auth: request.headers.authorization, session: request.headers["x-noyau-session-id"], body }); response.writeHead(204).end(); });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  await fs.mkdir(path.join(root, "data"));
  await fs.writeFile(path.join(root, "data", "access-token"), "secret-token\n");
  await fs.mkdir(path.join(root, "run"), { mode: 0o700 });
  const env = { NOYAU_API_URL: `https://127.0.0.1:${server.address().port}`, NOYAU_DATA_DIR: path.join(root, "data"), XDG_RUNTIME_DIR: path.join(root, "run"), NOYAU_SESSION_ID: "agent-1" };
  const waitFor = async (count) => { for (let i = 0; i < 100 && received.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 20)); };

  const first = await run(env, '{"session_id":"abc"}');
  assert.equal(first.code, 0);
  assert.equal(first.out, "");
  await waitFor(1);
  assert.deepEqual(received, [{ url: "/api/hooks/claude-statusline", auth: "Bearer secret-token", session: "agent-1", body: '{"session_id":"abc"}' }]);

  // Within the interval: nothing more is sent for that session, another session still reports.
  await run(env, '{"session_id":"abc"}');
  await run({ ...env, NOYAU_SESSION_ID: "agent-2" }, "{}");
  await waitFor(2);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(received.map((item) => item.session), ["agent-1", "agent-2"]);

  // Past the interval the next refresh reports again.
  await run({ ...env, NOYAU_STATUSLINE_INTERVAL: "0" }, "{}");
  await waitFor(3);
  assert.equal(received.length, 3);

  // An id that is not a session id never becomes a path.
  await run({ ...env, NOYAU_SESSION_ID: "../escape" }, "{}");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(received.length, 3);
  assert.deepEqual((await fs.readdir(root)).sort(), ["data", "run"]);
});

test("the relay writes no stamp into a directory it does not own or that is a link", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "statusline-"));
  onTeardown(t, () => removeTempDir(root));
  const target = path.join(root, "elsewhere");
  await fs.mkdir(target);
  await fs.mkdir(path.join(root, "run"));
  await fs.symlink(target, path.join(root, "run", `noyau-statusline-${process.getuid()}`));
  const result = await run({ XDG_RUNTIME_DIR: path.join(root, "run"), NOYAU_SESSION_ID: "agent-1", NOYAU_DATA_DIR: path.join(root, "missing") }, "{}");
  assert.equal(result.code, 0);
  assert.deepEqual(await fs.readdir(target), []);
});
