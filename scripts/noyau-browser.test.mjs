// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { handleMessage } from "./noyau-desktop-mcp.mjs";
import { screenClient } from "./screen-client.mjs";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "noyau-browser.mjs");
const run = promisify(execFile);

test("noyau-browser sends the agent's actions to its own mission browser", async (t) => {
  const calls = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      calls.push({ method: request.method, url: request.url, auth: request.headers.authorization, body: raw ? JSON.parse(raw) : null });
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/read")) return response.end(JSON.stringify({ url: "http://shop.test/", title: "Shop", text: "Hello", isTruncated: false, controls: [{ tag: "button", type: "", label: "Buy", selector: "#buy", center: { x: 1, y: 2 } }] }));
      if (request.url.endsWith("/action") && request.body?.type === "press") return response.end("{}");
      response.end(JSON.stringify({ step: { action: "click" }, state: { url: "http://shop.test/" } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  const page = await run(process.execPath, [script, "read"], { env });
  assert.match(page.stdout, /# Shop/);
  assert.match(page.stdout, /1\. \[button\] Buy {2}#buy/);
  await run(process.execPath, [script, "click", "40", "60"], { env });
  await run(process.execPath, [script, "type", "input[name=q]", "red", "boots", "--secret"], { env });
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [["GET", "/api/sessions/agent-one/browser/read"], ["POST", "/api/sessions/agent-one/browser/action"], ["POST", "/api/sessions/agent-one/browser/action"]]);
  assert.deepEqual(calls[1].body, { type: "click", x: 40, y: 60 });
  assert.deepEqual(calls[2].body, { type: "type", selector: "input[name=q]", text: "red boots", secret: true });
  assert.equal(calls[0].auth, "Bearer nya_test");
});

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

test("noyau-browser read and ask say when the page is a bot check, so the agent stops asking in a loop", async (t) => {
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/read")) return response.end(JSON.stringify({ url: "https://www.npmjs.com/login", title: "Just a moment...", text: "Performing security verification", isTruncated: false, controls: [], botCheck: "cloudflare" }));
      if (request.url.endsWith("/browser/ask")) return response.end(JSON.stringify({ id: "ask-a-0a0b0c", reason: "x", botCheck: "cloudflare", url: "https://www.npmjs.com/login" }));
      response.end(JSON.stringify({ id: "ask-a-0a0b0c", status: "done", vaultSaved: [], botCheck: "cloudflare" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  const page = await run(process.execPath, [script, "read"], { env });
  assert.match(page.stdout, /\[bot check: cloudflare\] .*npm login --auth-type=web/);
  const asked = await run(process.execPath, [script, "ask", "Tick", "the", "box", "--timeout", "1"], { env });
  assert.match(asked.stderr, /\[bot check: cloudflare\] .*their own browser/);
  assert.equal(JSON.parse(asked.stdout).status, "done");
});

test("noyau-browser help carries the browsing rules the launch prompt points to, without Node's TLS warning", async () => {
  const { stdout, stderr } = await run(process.execPath, [script, "help"]);
  for (const rule of [/taken over/, /"lent": true/, /Cookie banners/, /captcha/, /bot check/, /fill-secret --generate/, /api\.fxtwitter\.com/, /r\.jina\.ai/]) assert.match(stdout, rule);
  assert.doesNotMatch(stderr, /NODE_TLS_REJECT_UNAUTHORIZED/);
});

test("read, screenshot and windows print what the person left on the screen", async (t) => {
  const handBack = { from: { title: "Basket" }, to: { title: "Payment é" }, personNote: "Address filled" };
  const server = http.createServer((request, response) => {
    if (request.url.endsWith("/screenshot")) return response.writeHead(200, { "content-type": "image/png", "x-image-width": "2", "x-image-height": "1", "x-hand-back": "1" }).end("png");
    response.setHeader("content-type", "application/json");
    if (request.url.includes("/screen/hand-back")) return response.end(JSON.stringify(request.method === "GET" ? { handBack, atMs: 1 } : { taken: true }));
    if (request.url.endsWith("/browser/read")) return response.end(JSON.stringify({ handBack, url: "http://shop.test/", title: "Shop", text: "", controls: [] }));
    return response.end(JSON.stringify({ step: { windows: [], handBack } }));
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hand-back-"));
  t.after(async () => { server.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  const screen = path.join(path.dirname(script), "noyau-screen.mjs");
  const outputs = await Promise.all([[script, "read"], [screen, "screenshot", path.join(dir, "shot.png")], [screen, "windows"]].map((args) => run(process.execPath, args, { env })));
  for (const { stdout } of outputs) assert.match(stdout, /Payment é[^]*Address filled/);
  const reply = await handleMessage({ id: 1, method: "tools/call", params: { name: "screenshot" } }, () => screenClient(env));
  assert.match(reply.result.content[1].text, /Payment é.*Address filled/);
});

test("noyau-screen reads any window and clicks by text or by place", async (t) => {
  const bodies = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      bodies.push(JSON.parse(raw));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ step: bodies.at(-1).type === "read" ? { page: { title: "Note 1", text: "Hello", controls: [{ tag: "menuitem", type: "", label: "File", x: 10, y: 20, width: 40, height: 10 }] } } : { action: "click" } }));
    });
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  const env = { ...process.env, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}`, NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: "agent-one" };
  const screen = (...args) => run(process.execPath, [path.join(path.dirname(script), "noyau-screen.mjs"), ...args], { env });
  assert.match((await screen("read")).stdout, /# Note 1[^]*Hello[^]*\[menuitem\] File {2}30 25/);
  await screen("click", "New Window", "--double");
  await screen("click", "30", "25");
  assert.deepEqual(bodies.slice(1), [{ type: "click", label: "New Window", button: "left", count: 2 }, { type: "click", x: 30, y: 25, button: "left", count: 1 }]);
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
