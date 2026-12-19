// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../../../server/voice-commands.js";
import { commandExamples } from "./voice-examples.js";

test("every command shown in the voice panel works", () => {
  const sessions = [{ id: "sh", name: "Shell", assistant: "shell", managed: true }, { id: "a1", name: "Kinvote", assistant: "claude", managed: true }];
  const examples = commandExamples(sessions);
  assert.equal(examples.length, 5);
  const commands = examples.map((example) => parseCommand(example, { agents: [{ id: "a1", name: "Kinvote" }], projects: [] }));
  assert.deepEqual(commands.map((command) => [command.action, command.id || command.view || null]), [["open-agent", "a1"], ["view", "todos"], ["view", "projects"], ["mute", null], ["stop-listening", null]]);
  assert.equal(commandExamples([]).length, 4);
});
