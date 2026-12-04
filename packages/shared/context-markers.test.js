// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { slashContextKind, contextMarker, appendContextEvent, hideMarkedCommands } from "./context-markers.js";

test("commands recognized per engine", () => {
  assert.equal(slashContextKind("claude", "/clear"), "clear");
  assert.equal(slashContextKind("codex", "/new"), "clear");
  assert.equal(slashContextKind("claude", "/new"), null);
  assert.equal(slashContextKind("codex", " /compact garde les décisions "), "compact");
  assert.equal(slashContextKind("claude", "/compactage"), null);
  assert.equal(slashContextKind("claude", "fais /clear"), null);
  assert.equal(slashContextKind("claude", "/clear\npuis autre chose"), null);
});

test("marker and bounded history", () => {
  assert.deepEqual(contextMarker("claude", "/compact focus tests", 7), { kind: "compact", manual: true, command: "/compact focus tests", at: 7 });
  assert.equal(contextMarker("claude", "Bonjour"), null);
  assert.equal(appendContextEvent(Array.from({ length: 50 }, (_, i) => ({ at: i })), { at: 99 }).length, 50);
});

test("the command rendered as a message makes way for the separator", () => {
  const events = [{ kind: "compact", manual: true, command: "/compact", at: 1000 }];
  const messages = [{ direction: "in", text: "/compact", at: 1500 }, { direction: "in", text: "/compact", at: 900000 }, { direction: "in", text: "Bonjour", at: 1200 }];
  assert.deepEqual(hideMarkedCommands(messages, events).map((message) => message.at), [900000, 1200]);
});
