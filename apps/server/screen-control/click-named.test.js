// SPDX-License-Identifier: AGPL-3.0-only
// Clicking a control of any application by the text it shows.
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const control = (label, x, y, over = {}) => ({ tag: "button", type: "", label, x, y, width: 80, height: 20, ...over });

async function open(t, controls, { mode = "autonomous", ...over } = {}) {
  const driver = {
    clicks: [], at: null, shade: 0, page: { title: "Note 1", url: "", text: "", controls },
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => driver.at || { x: 1, y: 1 },
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, press: async () => {}, type: async () => {}, wheel: async () => {},
    move: async (point) => { driver.at = point; }, button: async (_name, isDown) => { if (isDown) { driver.clicks.push([driver.at.x, driver.at.y]); driver.shade = 200 - driver.shade; } },
    capture: async (area) => { const widthPx = area?.width || 1280; const heightPx = area?.height || 800; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, driver.shade) }; },
    windows: async () => [{ id: 1, title: "Note 1", app: "editor", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    readPage: async () => driver.page, ...over,
  };
  const session = await new ScreenSession({ sessionId: "agent", driver, mode }).start();
  t.after(() => session.close());
  return { driver, session };
}

test("two controls with the same text: an open menu wins, otherwise nothing is clicked and their places are given", async (t) => {
  const { driver, session } = await open(t, [control("New", 100, 100), control("New", 300, 200, { tag: "menuitem", inMenu: true })]);
  await session.clickNamed("New");
  assert.deepEqual(driver.clicks, [[300, 200]]);
  driver.page.controls = [control("Delete", 100, 100), control("Delete", 300, 200)];
  await assert.rejects(session.clickNamed("Delete"), /2 controls match "Delete": \[button\] Delete at 100 100 ; \[button\] Delete at 300 200\. Click the right one by its place/);
  assert.equal(driver.clicks.length, 1);
});

test("a protected window is neither read nor clicked", async (t) => {
  const { driver, session } = await open(t, [control("Copy", 20, 10)], { windows: async () => [{ id: 1, title: "KeePassXC - Passwords.kdbx", app: "keepassxc", x: 0, y: 0, width: 1280, height: 800, isActive: true }] });
  await assert.rejects(session.clickNamed("Copy"), { statusCode: 403 });
  assert.deepEqual(driver.clicks, []);
});
