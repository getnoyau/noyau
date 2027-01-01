// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The computer's screen is a Mac's: here the page runs against a stand-in for it, with real H.264 pictures, in a browser that
// has the decoder. The Mac side is covered by the helper's own tests.
test.use({ channel: "chrome" });

let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

// -> [{ isKey, bytes (base64), codec }] : twelve pictures of 640x360, made by the browser's encoder.
const encodePictures = (page) => page.evaluate(async () => {
  const out = [];
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      out.push({ isKey: chunk.type === "key", bytes: btoa(String.fromCharCode(...bytes)), codec: meta?.decoderConfig?.codec });
    },
    error(error) { throw error; },
  });
  encoder.configure({ codec: "avc1.42001f", width: 640, height: 360, avc: { format: "annexb" }, latencyMode: "realtime" });
  const canvas = new OffscreenCanvas(640, 360);
  const context = canvas.getContext("2d");
  for (let index = 0; index < 12; index += 1) {
    context.fillStyle = "#1d4ed8";
    context.fillRect(0, 0, 640, 360);
    context.fillStyle = "#fff";
    context.fillRect(40 + index * 20, 120, 120, 120);
    const frame = new VideoFrame(canvas, { timestamp: index * 16_666 });
    encoder.encode(frame, { keyFrame: index === 0 });
    frame.close();
  }
  await encoder.flush();
  return out;
});

async function openScreen(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: width < 700, ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const page = await context.newPage();
  const errors = [];
  const sent = [];
  let pictures = [];
  let socket = null;
  let isOn = false;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/remote-screen", (route) => route.fulfill({ json: route.request().method() === "PUT" ? { enabled: (isOn = route.request().postDataJSON().enabled) } : { available: true, enabled: isOn, methods: { password: true, passkeys: 0 }, active: null } }));
  await page.route("**/api/remote-screen/unlock", (route) => (route.request().postDataJSON().password === "right" ? route.fulfill({ json: { ticket: "t" } }) : route.fulfill({ status: 401, json: { error: "Confirmation refused: incorrect password or passkey.", confirmRequired: true } })));
  await page.route("**/api/remote-screen/stop", (route) => route.fulfill({ json: { active: null } }));
  await page.routeWebSocket(/\/ws\/remote-screen/, (ws) => {
    socket = ws;
    ws.onMessage((raw) => {
      const message = JSON.parse(raw);
      sent.push(message);
      if (message.t !== "open") return;
      ws.send(JSON.stringify({ t: "codec", codec: pictures[0].codec }));
      ws.send(JSON.stringify({ t: "started", width: 640, height: 360 }));
      pictures.forEach((picture, index) => {
        const header = Buffer.alloc(5);
        header.writeUInt8(picture.isKey ? 1 : 0, 0);
        header.writeUInt32BE(index + 1, 1);
        ws.send(Buffer.concat([header, Buffer.from(picture.bytes, "base64")]));
      });
    });
  });
  await page.goto(`${noyau.url}/`);
  pictures = await encodePictures(page);
  if (width < 700) {
    await page.locator('[data-tab="space"]').click();
    await page.getByRole("button", { name: "Remote control" }).click();
  } else {
    await page.getByRole("button", { name: "Test's account" }).click();
    await page.getByRole("button", { name: "Control this computer" }).click();
  }
  const dialog = page.getByRole("dialog", { name: "Control this computer" });
  // Off until the owner turns it on.
  await expect(dialog.getByRole("button", { name: "See and control it here" })).toHaveCount(0);
  await dialog.getByRole("switch", { name: "Show this screen inside Noyau" }).click();
  await dialog.getByRole("button", { name: "See and control it here" }).click();
  return { context, page, dialog, sent, errors, socket: () => socket };
}

for (const width of [1280, 390]) {
  test(`the screen opens after the password, draws the pictures and sends what is done on it (${width} px)`, async ({ browser }) => {
    const { context, page, dialog, sent, errors, socket } = await openScreen(browser, width);
    await dialog.getByLabel("Your Noyau password").fill("wrong");
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("incorrect password");
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    await page.screenshot({ path: shotPath(`remote-screen-confirm-${width}.png`) });
    await dialog.getByLabel("Your Noyau password").fill("right");
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    const picture = page.locator(".ny-screen-picture");
    await expect(picture).toHaveAttribute("data-pictures", "12");
    await expect.poll(() => sent.filter((m) => m.t === "ack").map((m) => m.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await auditUi(page, { scope: ".ny-screen" })).toEqual([]);
    // Nothing of the app shows through, and Stop needs no scrolling on a phone.
    await expect(page.locator(".ny-screen")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.locator(".ny-screen-stop")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: shotPath(`remote-screen-live-${width}.png`) });

    const box = await picture.boundingBox();
    expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
    sent.length = 0;
    if (width < 700) {
      await page.touchscreen.tap(box.x + box.width / 4, box.y + box.height / 2);
      await expect.poll(() => sent.map((m) => `${m.t}:${m.button}`)).toEqual(["down:left", "up:left"]);
      expect(sent[0].x).toBeCloseTo(0.25, 1);
    } else {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4, { button: "right" });
      await expect.poll(() => sent.filter((m) => m.t !== "move").map((m) => `${m.t}:${m.button}`)).toEqual(["down:right", "up:right"]);
      sent.length = 0;
      await page.mouse.wheel(0, 120);
      await expect.poll(() => sent.filter((m) => m.t === "scroll")).toEqual([{ t: "scroll", dx: 0, dy: -120 }]);
      sent.length = 0;
      await page.keyboard.type("aé b");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Control+a");
      await expect.poll(() => sent.map((m) => m.text ?? m.combo).join("|")).toBe("a|é| |b|Enter|Meta+a");
    }
    sent.length = 0;
    await page.getByRole("button", { name: "Esc", exact: true }).click();
    await expect.poll(() => sent).toContainEqual({ t: "key", combo: "Escape" });

    socket().send(JSON.stringify({ t: "ended", reason: "stopped-at-computer" }));
    await expect(page.locator(".ny-screen [role=alert]")).toContainText("Stopped from the computer itself.");
    expect(await auditUi(page, { scope: ".ny-screen" })).toEqual([]);
    await page.locator(".ny-screen [role=alert]").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".ny-screen")).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });
}
