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
