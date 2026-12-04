// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import EN from "../web/src/locales/en.json" with { type: "json" };
import { errorKeys, messageKey } from "./error-keys.js";

test("an English API message maps to its catalog key, with the template's parameters", () => {
  assert.deepEqual(messageKey(EN["api.agentNotFound"]), { messageKey: "api.agentNotFound" });
  const [key, template] = Object.entries(EN).find(([name, text]) => name.startsWith("api.") && /^[^{]{8,}\{0\}[^{]*$/.test(text));
  const found = messageKey(template.replace("{0}", "demo-42"));
  assert.equal(found.messageKey.startsWith("api."), true, key);
  assert.equal(found.params[0], "demo-42");
  assert.equal(messageKey("A message nobody wrote."), null);
});

test("errorKeys adds the key to JSON error bodies and leaves the rest alone", () => {
  const sent = [];
  const response = { json: (body) => sent.push(body) };
  errorKeys({}, response, () => {});
  response.json({ error: EN["api.agentNotFound"], code: "x" });
  response.json({ ok: true });
  response.json({ error: "Unknown text." });
  assert.deepEqual(sent, [{ error: EN["api.agentNotFound"], code: "x", messageKey: "api.agentNotFound" }, { ok: true }, { error: "Unknown text." }]);
});
