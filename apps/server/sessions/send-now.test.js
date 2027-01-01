// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { sendNow, waitsInQueue } from "./send-now.js";

const TEXT = "Use the rounded version of the logo";
const QUEUED = "• Messages to be submitted after next tool call (press esc to interrupt and send immediately)";

/** A CLI with an input, one turn at a time and a queue. onKey: what its queue becomes when the turn is cut. */
function cli({ working = "", queue = [], input = "", history = [], onKey = "sends", hasConversation = true, startsAfterMs = 0, isDeaf = false } = {}) {
  const world = { now: 0, working, queue, input, history: [...history], conversation: [...history], cut: [], typed: 0, keys: [] };
  if (working) { world.history.push(working); world.conversation.push(working); }
  const take = (text) => { world.working = text; world.history.push(text); world.conversation.push(text); };
  const isVisible = () => world.working && world.now >= startsAfterMs;
  const screen = () => [...world.history.map((text) => `› ${text}`), ...(isVisible() ? ["• Working (1s • esc to interrupt)"] : []),
    ...(world.queue.length ? [QUEUED, ...world.queue.map((text) => `  ↳ ${text}`)] : []), "", `› ${world.input || "Ask Codex to do anything"}`, "", "  gpt-6 medium · ~/project"].join("\n");
  const deps = {
    assistant: "codex", text: TEXT, now: () => world.now, wait: async (ms) => { world.now += ms; }, capture: async () => screen(),
    press: async (key) => {
      world.keys.push(key);
      if (!world.working) return;
      world.cut.push(world.working);
      world.working = "";
      const waiting = world.queue.splice(0);
      if (onKey === "sends" && waiting.length) take(waiting.join("\n"));
      if (onKey === "returns") world.input = waiting.join("\n");
    },
    type: async () => { world.typed += 1; world.input = TEXT; },
    enter: async () => { if (isDeaf) return; if (world.input) { if (world.working) world.queue.push(world.input); else take(world.input); } world.input = ""; },
    hasArrived: async () => (hasConversation ? world.conversation.includes(TEXT) : null),
    hasRepliedSince: async () => false, isSpent: () => false, onIdle: async () => { world.isIdle = true; },
  };
  return { world, run: () => sendNow(deps) };
}

test("the turn that answers this very message is never cut", async () => {
  for (const options of [{ working: TEXT }, { working: TEXT, hasConversation: false }, { working: TEXT, startsAfterMs: 1_500, hasConversation: false }]) {
    const { world, run } = cli(options);
    assert.equal(await run(), "delivered");
    assert.deepEqual([world.keys, world.typed, world.working], [[], 0, TEXT]);
  }
});

test("a message behind another turn: that turn is cut and the message goes once, whatever the CLI does with its queue", async () => {
  for (const [onKey, decision, typed] of [["sends", "interrupt", 0], ["returns", "interrupt-enter", 0], ["drops", "interrupt-retype", 1]]) {
    for (const hasConversation of [true, false]) {
      if (onKey === "sends" && !hasConversation) continue;
      const { world, run } = cli({ working: "A long task", queue: [TEXT], onKey, hasConversation });
      assert.equal(await run(), decision, onKey);
      assert.deepEqual([world.cut, world.working, world.typed, world.keys.length], [["A long task"], TEXT, typed, 1], onKey);
      assert.equal(world.conversation.filter((text) => text === TEXT).length, 1, onKey);
    }
  }
});

test("without a conversation to read, a message the CLI sent by itself is not typed again", async () => {
  const { world, run } = cli({ working: "A long task", queue: [TEXT], hasConversation: false });
  assert.equal(await run(), "interrupt-pending");
  assert.deepEqual([world.working, world.typed], [TEXT, 0]);
});

test("a message its CLI took just as the key arrived, and dropped with the turn, is typed once more", async () => {
  const { world, run } = cli({ working: "A long task", queue: [TEXT], onKey: "drops" });
  const pressed = run();
  world.conversation.push(TEXT);
  assert.equal(await pressed, "interrupt-retype");
  assert.deepEqual([world.typed, world.working], [1, TEXT]);
});

test("the agent is not left as working when nothing runs after the keys", async () => {
  const deaf = cli({ input: TEXT, isDeaf: true });
  await deaf.run();
  assert.equal(deaf.world.isIdle, true);
  const { world, run } = cli({ working: "A long task", queue: [TEXT] });
  await run();
  assert.equal(world.isIdle, undefined);
});

test("text left in the input gets Enter; a message found nowhere is typed once", async () => {
  const left = cli({ input: TEXT });
  assert.equal(await left.run(), "enter");
  assert.equal(left.world.working, TEXT);
  const lost = cli();
  assert.equal(await lost.run(), "retype");
  assert.deepEqual([lost.world.typed, lost.world.working], [1, TEXT]);
});

test("the queue is read from its title or its place under the turn, and doubt is not a queue", () => {
  const turn = " ⠸ Thinking (esc to cancel, 8s)";
  assert.equal(waitsInQueue(`> Earlier\n${turn}\n${TEXT}\n>  `, TEXT), true);
  assert.equal(waitsInQueue(`Earlier\n  QUEUED\n  ${TEXT}\n${turn}`, TEXT), true);
  assert.equal(waitsInQueue(`> ${TEXT}\n${turn}\n>  `, TEXT), false);
  assert.equal(waitsInQueue(`${turn}\n>  `, TEXT), false);
});
