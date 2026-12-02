// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import zlib from "node:zlib";

// PNG portrait de téléphone (1206×2622) : doit tenir entier dans l'aperçu, sous l'encoche.
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}
const image = png(1206, 2622);

test("aperçu image : une capture de téléphone tient entière à 390 px", async ({ page }) => {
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

test("aperçu image : un échec de chargement s'affiche avec Réessayer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let calls = 0;
  await page.route("**/api/projects/**", (route) => { calls += 1; return calls <= 2 ? route.fulfill({ status: 502, body: "" }) : route.fulfill({ status: 200, contentType: "image/png", body: image }); });
  await page.goto("/e2e/file-preview-image.html");
  await expect(page.getByRole("alert")).toContainText("L'image n'a pas pu être chargée");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.locator(".project-file-preview-image")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
