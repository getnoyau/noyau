// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { telegramRouteAllowed } from "./telegram-loopback.js";

test("the Telegram token opens only the routes the bot needs", () => {
  for (const [method, url] of [["GET", "/api/sessions"], ["POST", "/api/sessions"], ["POST", "/api/sessions/noyau-agent-a1/message"], ["GET", "/api/sessions/noyau-agent-a1/prompt"], ["POST", "/api/sessions/noyau-agent-a1/prompt-answer"], ["GET", "/api/projects"], ["POST", "/api/uploads/image"]]) {
    assert.equal(telegramRouteAllowed(method, url), true, `${method} ${url}`);
  }
  for (const [method, url] of [["DELETE", "/api/sessions/noyau-agent-a1"], ["GET", "/api/telegram"], ["PUT", "/api/telegram/bot"], ["POST", "/api/sessions/../admin/message"], ["POST", "/api/sessions/a%2fb/message"], ["GET", "/api/admin/profiles"], ["POST", "/api/projects"]]) {
    assert.equal(telegramRouteAllowed(method, url), false, `${method} ${url}`);
  }
});
