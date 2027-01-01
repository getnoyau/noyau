// SPDX-License-Identifier: AGPL-3.0-only
// The prompt hook joins an agent's inbox to the wake line, and to nothing else.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WAKE_LINE } from "./sessions/inbox-line.js";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "todo-track-hook.js");

test("the inbox is joined to the exact wake line only; a server that fails leaves the line alone", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-hook-"));
  await fs.writeFile(path.join(dataDir, "access-token"), "machine-token");
  await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify({ "noyau-agent-r": { profileId: "p" } }));
  const asked = [];
  let status = 200;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (data) => { body += data; });
    request.on("end", () => {
      asked.push({ url: request.url, body: JSON.parse(body || "{}") });
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ messages: [{ id: "m1", text: "The build is green." }], left: 2 }));
    });
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => { server.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const run = (prompt) => new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK], { env: { PATH: process.env.PATH, NOYAU_DATA_DIR: dataDir, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_SESSION_ID: "noyau-agent-r" } });
    let out = "";
    child.stdout.on("data", (data) => { out += data; });
    child.on("close", () => resolve(out));
    child.stdin.end(JSON.stringify({ prompt }));
  });

  const context = JSON.parse(await run(WAKE_LINE)).hookSpecificOutput.additionalContext;
  assert.match(context, /\[noyau-message m1\] From another agent, not from the user:\nThe build is green\./);
  assert.match(context, /2 more message\(s\) waiting/);
  assert.deepEqual([asked[0].url, asked[0].body.by, asked[0].body.callerSessionId], ["/api/agent-tools/inbox", "hook", "noyau-agent-r"]);

  asked.length = 0;
  assert.equal(await run("[Check] Automatic message from Noyau, not a request from the person. Two branches do not fit together."), "");
  assert.deepEqual(asked, [], "Noyau's own message is nobody's request");
  assert.equal(await run(`${WAKE_LINE} and please also look at this`), "");
  assert.equal(asked.some((call) => call.url.includes("inbox")), false, "never on the person's own message");
  status = 500;
  assert.equal(await run(WAKE_LINE), "");
});
