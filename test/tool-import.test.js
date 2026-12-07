// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseOpenWebUiExport } from "../apps/server/tool-import/open-webui.js";

test("parseOpenWebUiExport extracts endpoints, prompts and archived chats", () => {
  const parsed = parseOpenWebUiExport([
    { command: "/review", title: "Revue strict", content: "Vérifie chaque diff." },
    { OPENAI_API_BASE_URL: "http://127.0.0.1:11434/v1" },
    { title: "Migration SQL", chat: { messages: [{ role: "user", content: "Plan ?" }, { role: "assistant", content: "OK." }] } },
  ]);
  assert.equal(parsed.providers.length, 1);
  assert.equal(parsed.providers[0].baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(parsed.notes.length, 2);
  assert.equal(parsed.notes[0].kind, "prompt");
  assert.equal(parsed.notes[1].kind, "chat");
});
