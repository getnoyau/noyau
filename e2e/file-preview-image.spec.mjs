// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import zlib from "node:zlib";

// Phone portrait PNG (1206×2622): must fit whole in the preview, under the notch.
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}
const image = png(1206, 2622);

test("image preview: a phone screenshot fits whole at 390 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/projects/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: image }));
  await page.goto("/e2e/file-preview-image.html");
  const img = page.locator(".project-file-preview-image");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBe(1206);
  // The full-screen sheet slides in: measure once it has settled.
  await page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));
  const box = await img.boundingBox();
  const stage = await page.locator(".project-file-preview-image-container").boundingBox();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  expect(box.height).toBeGreaterThan(200);
  expect(box.y).toBeGreaterThanOrEqual(stage.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
  expect(box.width).toBeLessThanOrEqual(390);
});

test("image preview: a load failure shows with Réessayer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let calls = 0;
  await page.route("**/api/projects/**", (route) => { calls += 1; return calls <= 2 ? route.fulfill({ status: 502, body: "" }) : route.fulfill({ status: 200, contentType: "image/png", body: image }); });
  await page.goto("/e2e/file-preview-image.html");
  await expect(page.getByRole("alert")).toContainText("L'image n'a pas pu être chargée");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.locator(".project-file-preview-image")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("image preview: real zoom, reachable edges, readable long name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = png(3000, 840);
  await page.route("**/api/projects/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: wide }));
  await page.goto("/e2e/file-preview-image.html?name=maquette-mobile-00-planche-complete.png");
  const img = page.locator(".project-file-preview-image");
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBe(3000);
  await page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));
  const fitted = (await img.boundingBox()).width;
  expect(fitted).toBeLessThanOrEqual(390);
  // Title on up to two lines; size and dimensions on a single line.
  const title = await page.locator(".ny-modal-title").evaluate((el) => ({ lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)), text: el.textContent }));
  expect(title.lines).toBeLessThanOrEqual(2);
  const meta = await page.locator(".project-file-preview-meta").evaluate((el) => el.getBoundingClientRect().height);
  expect(meta).toBeLessThan(30);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-fit.png") });
  await page.getByRole("button", { name: "Zoom avant" }).click();
  await page.getByRole("button", { name: "Zoom avant" }).click();
  await expect.poll(async () => (await img.boundingBox()).width).toBeGreaterThan(fitted * 2);
  const scroll = page.locator(".zoomable-image-scroll");
  const reach = await scroll.evaluate((el) => { el.scrollLeft = 0; const left = el.querySelector("img").getBoundingClientRect().left >= el.getBoundingClientRect().left - 1; el.scrollLeft = el.scrollWidth; const right = el.querySelector("img").getBoundingClientRect().right <= el.getBoundingClientRect().right + 1; return { left, right, scrolls: el.scrollWidth > el.clientWidth }; });
  expect(reach).toEqual({ left: true, right: true, scrolls: true });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-zoom.png") });
  await page.getByRole("button", { name: "Ajuster" }).click();
  await expect.poll(async () => Math.round((await img.boundingBox()).width)).toBe(Math.round(fitted));
});
