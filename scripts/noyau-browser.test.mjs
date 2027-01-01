// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "noyau-browser.mjs");
const run = promisify(execFile);

test("noyau-browser ask waits for the hand-back and fill-secret returns only the entry name", async (t) => {
  const calls = [];
  let polls = 0;
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      calls.push({ method: request.method, url: request.url, body: raw ? JSON.parse(raw) : null });
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/browser/ask")) return response.end(JSON.stringify({ id: "ask-a-0a0b0c", reason: "x" }));
      if (request.url.includes("/browser/ask/ask-a-0a0b0c?")) {
        polls += 1;
        return response.end(JSON.stringify(polls < 2 ? { status: "pending" } : { id: "ask-a-0a0b0c", status: "done", note: "Code typed", vaultSaved: [] }));
      }
      if (request.url.endsWith("/fill-secret")) return response.end(JSON.stringify({ name: "INSTAGRAM_NOYAU", filled: true }));
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  const asked = await run(process.execPath, [script, "ask", "Type", "the", "SMS", "code", "--timeout", "5"], { env });
  assert.equal(JSON.parse(asked.stdout).status, "done");
  assert.deepEqual(calls[0].body, { reason: "Type the SMS code" });
  assert.equal(polls, 2);
  await run(process.execPath, [script, "ask", "Type the SMS code", "Solve the captcha"], { env });
  assert.equal(calls.filter((call) => call.url.endsWith("/browser/ask")).at(-1).body.reason, "1. Type the SMS code\n2. Solve the captcha", "one card for all that is left");
  const filled = await run(process.execPath, [script, "fill-secret", "--generate", "--name", "INSTAGRAM_NOYAU", "--email", "hi@example.com", "--selector", "#pw"], { env });
  assert.deepEqual(JSON.parse(filled.stdout), { name: "INSTAGRAM_NOYAU", filled: true });
  assert.deepEqual(calls.at(-1).body, { generate: true, name: "INSTAGRAM_NOYAU", email: "hi@example.com", selector: "#pw" });
  await run(process.execPath, [script, "fill-secret", "--name", "INSTAGRAM_NOYAU"], { env });
  assert.deepEqual(calls.at(-1).body, { generate: false, name: "INSTAGRAM_NOYAU" });
});

test("noyau-browser takes --intent apart from the label, and refuses an option it does not know", async (t) => {
  const calls = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      calls.push(raw ? JSON.parse(raw) : null);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ step: { action: "click" }, state: { url: "http://shop.test/" } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  await run(process.execPath, [script, "click", "Sign in", "--intent", "sign-in"], { env });
  await run(process.execPath, [script, "press", "Enter", "--intent", "publish"], { env });
  await run(process.execPath, [script, "type", "#q", "--", "--help", "me"], { env });
  assert.deepEqual(calls, [
    { type: "click", selector: "Sign in", intent: "sign-in" },
    { type: "press", key: "Enter", intent: "publish" },
    { type: "type", selector: "#q", text: "--help me", secret: false },
  ]);
  for (const args of [["click", "Publish", "--force"], ["type", "#q", "hello", "--intent", "publish"], ["go", "http://shop.test/", "--new"], ["click", "x", "--intent=publish"]]) {
    await assert.rejects(run(process.execPath, [script, ...args], { env }), (error) => error.code === 1 && /Unknown option/.test(error.stderr), args.join(" "));
  }
  assert.equal(calls.length, 3, "a refused command does nothing");
});
