// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createPluginApiTokens } from "../plugins/api-token.js";
import { createTelegramApiTokens, telegramNoyauClient, telegramRouteAllowed } from "./telegram-loopback.js";

test("the Telegram token opens only the routes the bot needs", () => {
  for (const [method, url] of [["GET", "/api/sessions"], ["POST", "/api/sessions"], ["POST", "/api/sessions/noyau-agent-a1/message"], ["GET", "/api/sessions/noyau-agent-a1/prompt"], ["POST", "/api/sessions/noyau-agent-a1/prompt-answer"], ["GET", "/api/projects"], ["POST", "/api/uploads/image"]]) {
    assert.equal(telegramRouteAllowed(method, url), true, `${method} ${url}`);
  }
  for (const [method, url] of [["DELETE", "/api/sessions/noyau-agent-a1"], ["GET", "/api/telegram"], ["PUT", "/api/telegram/bot"], ["POST", "/api/sessions/../admin/message"], ["POST", "/api/sessions/a%2fb/message"], ["GET", "/api/admin/profiles"], ["POST", "/api/projects"]]) {
    assert.equal(telegramRouteAllowed(method, url), false, `${method} ${url}`);
  }
});

test("a token is bound to its profile, method and path, and plugin and Telegram tokens do not mix", () => {
  const tokens = createTelegramApiTokens();
  const plugins = createPluginApiTokens();
  const token = tokens.issue({ pluginId: "telegram", profileId: "ada", method: "POST", path: "/api/sessions/noyau-agent-a1/message" });
  assert.match(token, /^nct_/);
  assert.deepEqual(tokens.verify(token, { method: "POST", url: "/api/sessions/noyau-agent-a1/message" }), { pluginId: "telegram", profileId: "ada" });
  assert.equal(tokens.verify(token, { method: "POST", url: "/api/sessions/noyau-agent-b2/message" }), null);
  assert.equal(plugins.verify(token, { method: "POST", url: "/api/sessions/noyau-agent-a1/message" }), null);
  assert.equal(tokens.verify(plugins.issue({ pluginId: "x", profileId: "ada", method: "GET", path: "/api/sessions" }), { method: "GET", url: "/api/sessions" }), null);
  assert.throws(() => tokens.issue({ pluginId: "telegram", profileId: "ada", method: "GET", path: "/api/telegram" }), /not allowed/);
});

test("the client signs each call and sends uploads as multipart", async () => {
  const requests = [];
  const tokens = createTelegramApiTokens();
  const client = telegramNoyauClient({ tokens, profileId: "ada", request: async (method, apiPath, options) => { requests.push({ method, apiPath, ...options }); return { path: "/up/x.png", prompt: null }; } });
  await client.send("noyau-agent-a1", "hello");
  await client.upload("noyau-agent-a1", { buffer: Buffer.from("img"), name: "x.png", type: "image/png", image: true });
  assert.equal(requests[0].body, JSON.stringify({ text: "hello" }));
  assert.equal(tokens.verify(requests[0].headers.authorization.slice(7), { method: "POST", url: "/api/sessions/noyau-agent-a1/message" }).profileId, "ada");
  assert.equal(requests[0].headers["x-noyau-caller"], "Telegram");
  assert.equal(requests[1].apiPath, "/api/uploads/image");
  assert.match(requests[1].contentType, /^multipart\/form-data; boundary=/);
  const body = requests[1].body.toString("latin1");
  assert.match(body, /name="sessionId"\r\n\r\nnoyau-agent-a1/);
  assert.match(body, /name="image"; filename="x.png"/);
});
