// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { handleMessage } from "./noyau-desktop-mcp.mjs";
import { screenClient } from "./screen-client.mjs";

const ENV = { NOYAU_AGENT_TOKEN: "token", NOYAU_SESSION_ID: "noyau-agent-own", NOYAU_API_URL: "http://noyau.test" };
const call = (name, args = {}) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

function fakeScreen(answer) {
  const requests = [];
  const screen = screenClient(ENV, async (url, { method, headers, body }) => {
    requests.push({ method, path: url.replace(`${ENV.NOYAU_API_URL}/api/sessions/${ENV.NOYAU_SESSION_ID}/screen`, ""), headers, body: body && JSON.parse(body) });
    return answer(requests.at(-1));
  });
  return { requests, getScreen: () => screen };
}

test("tools call the screen API as the agent; a screenshot comes back as an image", async () => {
  const { requests, getScreen } = fakeScreen(({ path }) => (path.startsWith("/screenshot")
    ? new Response(Buffer.from("png"), { headers: { "content-type": "image/png", "x-image-width": "1280", "x-image-height": "720" } })
    : Response.json({ step: { action: "click" } })));
  const shot = await handleMessage(call("screenshot"), getScreen);
  assert.deepEqual(shot.result.content, [{ type: "image", data: Buffer.from("png").toString("base64"), mimeType: "image/png" }, { type: "text", text: "1280x720" }]);
  await handleMessage(call("drag", { fromX: 1, fromY: 2, toX: 3, toY: 4 }), getScreen);
  assert.deepEqual(requests[1].body, { type: "drag", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
  assert.equal(requests[1].headers.authorization, "Bearer token");
});

test("a refusal reaches the agent as a tool error with Noyau's own words", async () => {
  const { getScreen } = fakeScreen(() => Response.json({ error: "Screen control is off for this agent." }, { status: 403 }));
  const { result } = await handleMessage(call("click", { x: 1, y: 1 }), getScreen);
  assert.deepEqual([result.isError, result.content[0].text], [true, "Screen control is off for this agent."]);
});
