// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { foregroundSvg, logoMarkup } from "../scripts/android-icons.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("adaptive foreground keeps the logo inside the 66 dp safe zone, centred", async () => {
  const logo = logoMarkup(await fs.readFile(path.join(root, "apps/web/public/icon.svg"), "utf8"));
  assert.doesNotMatch(logo, /<rect/);
  const { data, info } = await sharp(foregroundSvg(logo), { density: 288 }).resize(432, 432).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let maxDistance = 0; let sumX = 0; let sumY = 0; let count = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] < 16) continue;
    maxDistance = Math.max(maxDistance, Math.hypot(x + 0.5 - 216, y + 0.5 - 216)); sumX += x; sumY += y; count++;
  }
  const safeRadius = (33 / 108) * 432;
  assert.ok(maxDistance <= safeRadius, `logo reaches ${maxDistance.toFixed(1)} px, safe radius ${safeRadius} px`);
  assert.ok(maxDistance >= safeRadius * 0.9, `logo too small: ${maxDistance.toFixed(1)} px`);
  assert.ok(Math.abs(sumX / count - 216) < 20 && Math.abs(sumY / count - 216) < 20);
});
