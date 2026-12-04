// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { agentAlertIdentity, agentAlertTitle, agentAlertBody } from "../packages/shared/agent-alerts.js";
test("notifications identify project and agent without duplicate names or control characters", () => {
 assert.equal(agentAlertIdentity("Atlas", "Telegram"), "Atlas · Telegram"); assert.equal(agentAlertIdentity("Atlas", "atlas"), "atlas");
 assert.equal(agentAlertIdentity("Atlas\n", "Bot\u202e"), "Atlas · Bot"); assert.equal(agentAlertIdentity("", ""), "Noyau Agent");
 assert.equal(agentAlertTitle("Atlas", "Bot"), "Atlas"); assert.equal(agentAlertBody("waiting", "Bot"), "Bot is waiting for your reply."); assert.equal(agentAlertBody("done", "Bot"), "Bot finished replying.");
});
