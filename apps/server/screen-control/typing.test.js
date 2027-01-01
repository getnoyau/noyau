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
