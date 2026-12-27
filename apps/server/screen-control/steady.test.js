// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ComputerTab } from "../computer-tab.js";
import { ScreenSession } from "./session.js";

const SCREEN = { widthPx: 400, heightPx: 300 };

// A screen of flat colour pixels (BGRA): `shifted` moves the page down 60 px, like suggested accounts loading above a button.
function pagedDriver() {
  const driver = { calls: [], shifted: false };
  const pixelAt = (x, y) => {
    const row = driver.shifted ? y - 60 : y;
    const isButton = row >= 100 && row < 140 && x >= 150 && x < 250;
    return isButton ? [255, 255, 255, 0] : [(x * 3 + row) % 40 + 60, 90, (x + row * 2) % 50 + 40, 0];
  };
  const capture = async (area) => {
    const box = area || { x: 0, y: 0, width: SCREEN.widthPx, height: SCREEN.heightPx };
    const data = Buffer.alloc(box.width * box.height * 4);
    for (let row = 0; row < box.height; row += 1) for (let column = 0; column < box.width; column += 1) data.set(pixelAt(box.x + column, box.y + row), (row * box.width + column) * 4);
    return { widthPx: box.width, heightPx: box.height, data };
  };
  return Object.assign(driver, {
    open: async () => {}, size: async () => SCREEN, isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }),
    move: async () => {}, button: async (...args) => { driver.calls.push(["button", ...args]); }, wheel: async () => {}, press: async () => {},
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, capture,
    windows: async () => [{ id: 1, title: "Page - Google Chrome", app: "google-chrome", isActive: true }],
  });
}

const clicks = (driver) => driver.calls.filter(([name, , isDown]) => name === "button" && isDown).length;
const open = async (driver) => new ScreenSession({ sessionId: "agent", driver, mode: "autonomous" }).start();

test("a click lands when the screen still looks like the screenshot, and is refused when the page shifted under the target", async () => {
  const driver = pagedDriver();
  const session = await open(driver);
  await session.screenshot();
  await session.act("agent", { type: "click", x: 200, y: 120, fromShot: true });
  assert.equal(clicks(driver), 1);
  driver.shifted = true;
  await assert.rejects(session.act("agent", { type: "click", x: 200, y: 120, fromShot: true }), (error) => error.statusCode === 409 && /screen changed under the target/.test(error.message));
  assert.equal(clicks(driver), 1, "nothing was pressed");
  assert.equal(session.staleRefusals, 1);
  assert.ok(session.steps.some((step) => step.action === "stale-target"));
  await session.screenshot();
  await session.act("agent", { type: "click", x: 200, y: 180, fromShot: true });
  assert.equal(clicks(driver), 2, "after a new screenshot the agent can click again");
  await session.close();
});

test("a drag start is checked too; no screenshot, a click from a fresh read, or a far-away change do not block", async () => {
  const driver = pagedDriver();
  const session = await open(driver);
  await session.act("agent", { type: "click", x: 200, y: 120, fromShot: true });
  assert.equal(clicks(driver), 1, "nothing to compare with before a screenshot");
  await session.screenshot();
  driver.shifted = true;
  await assert.rejects(session.act("agent", { type: "drag", from: { x: 200, y: 120 }, to: { x: 300, y: 120 }, fromShot: true }), /screen changed under the target/);
  await session.act("agent", { type: "click", x: 200, y: 120 });
  assert.equal(clicks(driver), 2, "a click without fromShot (coordinates from a fresh page read) is not compared");
  await session.close();
});

// `noyau-browser read` prints places (@x,y) that the agent then clicks: they are of the moment of that read.
test("a click on a place given by the browser's page read is not compared with an older screenshot", async () => {
  const driver = pagedDriver();
  const session = await open(driver);
  const tab = new ComputerTab({ sessionId: "agent", profileId: "admin", url: "", now: Date.now, screenControl: { acquire: async () => session, get: () => session } });
  await session.screenshot();
  // The page changed since (the agent opened the sign-up), then the agent reads it.
  driver.shifted = true;
  await tab.read();
  await session.act("agent", { type: "click", x: 200, y: 180, fromShot: true });
  assert.equal(clicks(driver), 1);
  // The guard stays: a page that moves after the read still refuses the click.
  driver.shifted = false;
  await assert.rejects(session.act("agent", { type: "click", x: 200, y: 180, fromShot: true }), /screen changed under the target/);
  assert.equal(clicks(driver), 1);
  await session.close();
});
