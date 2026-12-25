// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./notify-hook.js", import.meta.url));

async function run(t, event, answer) {
  const received = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    received.push(JSON.parse(body));
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(answer));
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  const env = { PATH: process.env.PATH, NOYAU_SESSION_ID: "noyau-a", NOYAU_SANDBOX: "1", NOYAU_AGENT_TOKEN: "t", NOYAU_API_URL: `http://127.0.0.1:${server.address().port}` };
  const output = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [SCRIPT, "claude"], { env }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    child.stdin.end(JSON.stringify(event));
  });
  return { output, received };
}

test("the memory sent back after a compaction is printed the way Claude Code reads it", async (t) => {
  const { output, received } = await run(t, { hook_event_name: "SessionStart", source: "compact", session_id: "s1" }, { additionalContext: "memory" });
  assert.deepEqual(JSON.parse(output), { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "memory" } });
  assert.equal(received[0].event.source, "compact");
});

test("nothing is printed for any other event", async (t) => {
  assert.equal((await run(t, { hook_event_name: "Stop", session_id: "s1" }, { additionalContext: "memory" })).output, "");
});
