// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

// A field that shows what was typed or pasted, like a contenteditable composer; `glitch` makes typed text lose characters.
function composer({ glitch = false, readable = true } = {}) {
  const field = { text: "", calls: [], glitch };
  return Object.assign(field, {
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false,
    pointer: async () => ({ x: 1, y: 1 }), move: async () => {}, button: async () => {}, wheel: async () => {},
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false,
    capture: async () => ({ widthPx: 64, heightPx: 36, data: Buffer.alloc(64 * 36 * 4) }),
    windows: async () => [{ id: 1, title: "Compose / X - Google Chrome", app: "google-chrome", isActive: true }],
    press: async (combo) => { field.calls.push(["press", combo]); if (combo === "Control+a") field.text = ""; },
    type: async (text) => { field.calls.push(["type", text]); field.text += field.glitch ? text.replace(/e/g, "") : text; },
    paste: async (text) => { field.calls.push(["paste", text]); field.text += text; },
    fieldValue: async () => (readable ? field.text : null),
  });
}
const open = async (driver) => new ScreenSession({ sessionId: "agent", driver, mode: "autonomous" }).start();

test("short ASCII text is typed key by key; long or non-ASCII text goes through the clipboard", async () => {
  const driver = composer();
  const session = await open(driver);
  const short = await session.act("agent", { type: "type", text: "hello there" });
  assert.equal(short.typed.check, "matched");
  const long = "Thread 1/5: caf\u00e9 \u2615 and a link https://example.org/a?b=c&d=e \u2014 with a long enough line to paste";
  const pasted = await session.act("agent", { type: "type", text: long });
  assert.equal(pasted.typed.check, "matched");
  assert.deepEqual(driver.calls.map(([name]) => name), ["type", "paste"]);
  await session.close();
});

test("lines of a thread are pasted and Enter keeps the line breaks", async () => {
  const driver = composer();
  const session = await open(driver);
  await session.act("agent", { type: "type", text: "First \u00e9t\u00e9 post\nSecond post \ud83d\ude80 https://example.org" });
  assert.deepEqual(driver.calls.map(([name]) => name), ["paste", "type", "paste"]);
  await session.close();
});

test("a field that does not show what was typed is cleared and filled again through the clipboard, once", async () => {
  const driver = composer({ glitch: true });
  const session = await open(driver);
  const result = await session.act("agent", { type: "type", text: "keep every letter please" });
  assert.equal(result.typed.check, "retyped");
  assert.equal(driver.text, "keep every letter please");
  assert.deepEqual(driver.calls.map(([name]) => name), ["type", "press", "paste"]);
  await session.close();
});

test("a mismatch that cannot be fixed is reported, never claimed as typed", async () => {
  const driver = composer({ glitch: true });
  driver.paste = async (text) => { driver.text += text.replace(/e/g, ""); };
  const session = await open(driver);
  await assert.rejects(session.act("agent", { type: "type", text: "keep every letter please" }), /does not show exactly what was typed/);
  await session.close();
});

test("a field that cannot be read back is reported as unchecked, and text in a non-empty field is never wiped", async () => {
  const unreadable = composer({ readable: false });
  const session = await open(unreadable);
  assert.equal((await session.act("agent", { type: "type", text: "hello there" })).typed.check, "unchecked");
  await session.close();
  const filled = composer({ glitch: true });
  filled.text = "draft ";
  const other = await open(filled);
  await assert.rejects(other.act("agent", { type: "type", text: "keep every letter please" }), /does not show exactly/);
  assert.ok(!filled.calls.some(([name]) => name === "press"), "a draft already in the field is not selected and replaced");
  await other.close();
});

test("a clipboard that does not answer falls back to the keys, once, with no doubled text", async () => {
  const driver = composer();
  driver.paste = async () => { throw new Error("The clipboard is not available here"); };
  const session = await open(driver);
  const result = await session.act("agent", { type: "type", text: "Zo\u00e9 2026" });
  assert.equal(result.typed.check, "matched");
  assert.equal(driver.text, "Zo\u00e9 2026");
  assert.deepEqual(driver.calls.map(([name]) => name), ["type"]);
  await session.close();
});

test("text that ends with Enter is not read back: the field it filled is gone", async () => {
  const driver = composer();
  let reads = 0;
  const read = driver.fieldValue;
  driver.fieldValue = async () => { reads += 1; return read(); };
  const session = await open(driver);
  const result = await session.act("agent", { type: "type", text: "hello there\n" });
  assert.equal(result.typed.check, "unchecked");
  assert.equal(reads, 1, "only the read before typing");
  await session.close();
});

test("the retype selects all with the driver's own chord: on a Mac Control+a would leave the text and paste beside it", async () => {
  const field = composer({ glitch: true });
  const press = async (combo) => { field.calls.push(["press", combo]); if (combo === "Meta+a") field.text = ""; };
  const session = await open(Object.assign(field, { shortcuts: { selectAll: "Meta+a" }, press }));
  const result = await session.act("agent", { type: "type", text: "keep every letter please" });
  assert.equal(result.typed.check, "retyped");
  assert.equal(field.text, "keep every letter please");
  assert.deepEqual(field.calls.filter(([name]) => name === "press"), [["press", "Meta+a"]]);
});
