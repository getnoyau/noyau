// SPDX-License-Identifier: AGPL-3.0-only
import zlib from "node:zlib";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const VIEWPORTS = [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }];
const SCREEN = { widthPx: 1280, heightPx: 800 };
// The fake captcha: a click-the-square widget at the middle of the region the agent reported.
const SQUARE = { x: 900, y: 500, size: 80 };

// This screen sends no live frame: the app then asks for a still one after 4 s, at its next one-second check (use-mission-browser.js).
const STILL_FRAME_TIMEOUT_MS = 10_000;

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, tail]);
}
// A screen with one white square on a grey page, as a PNG.
function screenPng(isSolved) {
  const rows = [];
  for (let y = 0; y < SCREEN.heightPx; y += 1) {
    const row = Buffer.alloc(1 + SCREEN.widthPx * 3, 0x55);
    row[0] = 0;
    if (y >= SQUARE.y && y < SQUARE.y + SQUARE.size) for (let x = SQUARE.x; x < SQUARE.x + SQUARE.size; x += 1) { row[1 + x * 3] = isSolved ? 0x22 : 0xff; row[2 + x * 3] = 0xff; row[3 + x * 3] = isSolved ? 0x22 : 0xff; }
    rows.push(row);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(SCREEN.widthPx); header.writeUInt32BE(SCREEN.heightPx, 4); header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

async function mockScreen(page) {
  const server = { actions: [], controls: [], isSolved: false };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    const state = { ...SCREEN, controller: server.isSolved ? "agent" : "user", ask: null, steps: [] };
    if (pathname.endsWith("/screen/frame")) return json({ data: screenPng(server.isSolved).toString("base64"), ...SCREEN });
    if (pathname.endsWith("/screen/action")) {
      const action = request.postDataJSON();
      server.actions.push(action);
      if (action.type === "click" && action.x >= SQUARE.x && action.x <= SQUARE.x + SQUARE.size && action.y >= SQUARE.y && action.y <= SQUARE.y + SQUARE.size) server.isSolved = true;
      return json({ ok: true });
    }
    if (pathname.endsWith("/screen/control")) { const body = request.postDataJSON(); server.controls.push(body); if (body.controller === "agent") server.isSolved = true; return json(state); }
    if (pathname.endsWith("/screen/stream")) return route.fulfill({ status: 204, body: "" });
    if (pathname.endsWith("/screen")) return json({ open: true, kind: "screen", state, history: [] });
    return json({});
  });
  return server;
}

for (const viewport of VIEWPORTS) {
  test(`captcha card ${viewport.name}: shows the check zoomed, a tap solves it, Done hands back`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const server = await mockScreen(page);
    await page.goto("/e2e/captcha-card.html");
    const card = page.getByTestId("captcha-card");
    await expect(card).toContainText("Captcha to solve on shop.example");
    const image = page.getByTestId("captcha-view").locator("img").first();
    await expect(image).toBeVisible({ timeout: STILL_FRAME_TIMEOUT_MS });
    await page.waitForTimeout(600);
    // Zoomed on the region: the image is shown larger than the stage's fit.
    const box = await image.boundingBox();
    await page.screenshot({ path: shotPath(`captcha-card-${viewport.name}-1-zoomed.png`) });
    expect(Number.parseInt(await page.locator(".mission-browser-zoom").innerText(), 10)).toBeGreaterThanOrEqual(150);
    expect(await auditUi(page, { scope: ".nyds-captcha" })).toEqual([]);
    // The person taps the square: it is forwarded as a real click on the page (screen coordinates).
    const square = { x: box.x + ((SQUARE.x + SQUARE.size / 2) / SCREEN.widthPx) * box.width, y: box.y + ((SQUARE.y + SQUARE.size / 2) / SCREEN.heightPx) * box.height };
    await page.mouse.click(square.x, square.y);
    await expect.poll(() => server.actions.find((action) => action.type === "click")).toBeTruthy();
    const click = server.actions.find((action) => action.type === "click");
    expect(Math.abs(click.x - (SQUARE.x + SQUARE.size / 2))).toBeLessThan(8);
    expect(Math.abs(click.y - (SQUARE.y + SQUARE.size / 2))).toBeLessThan(8);
    await page.getByTestId("captcha-focus").click();
    await page.screenshot({ path: shotPath(`captcha-card-${viewport.name}-2-solved.png`) });
    await page.getByTestId("captcha-done").click();
    await expect.poll(() => server.controls).toEqual([{ controller: "agent", note: "Captcha done" }]);
  });
}

// A slider puzzle: the person presses the knob, drags it along the track and lets go on the gap. Every pointer action is the
// person's (never the agent's), with real intermediate points.
const SLIDER = { from: { x: 800, y: 550 }, to: { x: 1100, y: 550 } };

for (const [viewport, pointer] of [[VIEWPORTS[0], "mouse"], [VIEWPORTS[1], "touch"]]) {
  test.describe(`slider puzzle ${viewport.name}`, () => {
    test.use({ hasTouch: pointer === "touch" });
    test(`a press-drag-release in the card reaches the screen as ${pointer} down, moves and up`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const server = await mockScreen(page);
      await page.goto("/e2e/captcha-card.html");
      const image = page.getByTestId("captcha-view").locator("img").first();
      await expect(image).toBeVisible({ timeout: STILL_FRAME_TIMEOUT_MS });
      await page.waitForTimeout(600);
      const box = await image.boundingBox();
      const onScreen = (point) => ({ x: box.x + (point.x / SCREEN.widthPx) * box.width, y: box.y + (point.y / SCREEN.heightPx) * box.height });
      const start = onScreen(SLIDER.from);
      const end = onScreen(SLIDER.to);
      if (pointer === "mouse") {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 24 });
        await page.mouse.up();
      } else {
        const client = await page.context().newCDPSession(page);
        const touch = (type, x, y) => client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
        await touch("touchStart", start.x, start.y);
        for (let step = 1; step <= 24; step += 1) { await touch("touchMove", start.x + ((end.x - start.x) * step) / 24, start.y); await page.waitForTimeout(20); }
        await touch("touchEnd");
      }
      await expect.poll(() => server.actions.filter((action) => action.type === "pointer").at(-1)?.phase).toBe("up");
      const phases = server.actions.filter((action) => action.type === "pointer");
      expect(phases[0].phase).toBe("down");
      expect(Math.abs(phases[0].x - SLIDER.from.x)).toBeLessThan(12);
      expect(Math.abs(phases[0].y - SLIDER.from.y)).toBeLessThan(12);
      const moves = phases.filter((action) => action.phase === "move");
      expect(moves.length).toBeGreaterThanOrEqual(4);
      expect(new Set(moves.map((action) => action.x)).size).toBeGreaterThanOrEqual(4);
      const last = phases.at(-1);
      expect(Math.abs(last.x - SLIDER.to.x)).toBeLessThan(12);
      expect(server.actions.some((action) => action.type === "click")).toBe(false);
      expect(await auditUi(page, { scope: ".nyds-captcha" })).toEqual([]);
      await page.screenshot({ path: shotPath(`captcha-card-${viewport.name}-3-slider.png`) });
    });
  });
}
