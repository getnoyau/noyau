// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { AVATAR_MAX_BYTES, ProfileAvatarService } from "./profile-avatar.js";

const image = (format, width = 800, height = 600) => sharp({ create: { width, height, channels: 3, background: { r: 40, g: 120, b: 200 } } })[format]().toBuffer();

async function service(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-avatar-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, avatars: new ProfileAvatarService({ dir }) };
}

test("SVG, GIF, garbage and oversized uploads are refused", async (t) => {
  const { avatars } = await service(t);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
  await assert.rejects(avatars.save("sam", svg), (error) => error.statusCode === 415);
  await assert.rejects(avatars.save("sam", await image("gif")), (error) => error.statusCode === 415);
  await assert.rejects(avatars.save("sam", Buffer.from("not an image")), (error) => error.statusCode === 415);
  await assert.rejects(avatars.save("sam", Buffer.alloc(AVATAR_MAX_BYTES + 1)), (error) => error.statusCode === 413);
  await assert.rejects(avatars.save("sam", Buffer.alloc(0)), (error) => error.statusCode === 400);
  assert.equal(await avatars.exists("sam"), false);
});
