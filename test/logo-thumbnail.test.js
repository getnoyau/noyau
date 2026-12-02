// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { logoThumbnail } from "../server/logo-thumbnail.js";

test("shrinks a large logo once, keeps transparency, and leaves SVG alone and never serves a broken file raw", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "logo-thumb-"));
  const big = path.join(dir, "big.png");
  await sharp({ create: { width: 2048, height: 1024, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toFile(big);
  const cache = path.join(dir, "cache");
  const [first, same] = await Promise.all([logoThumbnail(big, cache), logoThumbnail(big, cache)]);
  assert.equal(first, same);
  const meta = await sharp(first).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ["webp", 192, 96, true]);
  assert.equal((await fs.readdir(cache)).length, 1);
  await sharp({ create: { width: 512, height: 512, channels: 3, background: "red" } }).png().toFile(big);
  assert.notEqual(await logoThumbnail(big, cache), first);
  const small = path.join(dir, "small.png");
  await sharp({ create: { width: 16, height: 16, channels: 3, background: "red" } }).png().toFile(small);
  assert.equal((await sharp(await logoThumbnail(small, cache)).metadata()).width, 16);
  const svg = path.join(dir, "a.svg");
  await fs.writeFile(svg, "<svg/>");
  assert.equal(await logoThumbnail(svg, cache), svg);
  const broken = path.join(dir, "broken.png");
  await fs.writeFile(broken, "nope");
  // Un « logo » illisible (texte, clé…) n'est pas renvoyé tel quel.
  assert.equal(await logoThumbnail(broken, cache), null);
  await fs.rm(dir, { recursive: true });
});
