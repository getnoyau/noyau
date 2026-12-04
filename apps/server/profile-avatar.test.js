// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { AVATAR_MAX_BYTES, ProfileAvatarService, avatarSize } from "./profile-avatar.js";
import { avatarUrl, sanitizeProfile } from "./profile-service.js";

const image = (format, width = 800, height = 600) => sharp({ create: { width, height, channels: 3, background: { r: 40, g: 120, b: 200 } } })[format]().toBuffer();

async function service(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-avatar-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, avatars: new ProfileAvatarService({ dir }) };
}

test("a PNG, JPEG or WebP is re-encoded as a square WebP without its metadata", async (t) => {
  const { avatars } = await service(t);
  for (const format of ["png", "jpeg", "webp"]) {
    const source = format === "jpeg" ? await sharp(await image("jpeg")).withMetadata({ exif: { IFD0: { Copyright: "secret-gps" } } }).jpeg().toBuffer() : await image(format);
    await avatars.save("sam", source);
    const stored = await fs.readFile(avatars.file("sam"));
    const meta = await sharp(stored).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.width, 512);
    assert.equal(meta.height, 512);
    assert.equal(meta.exif, undefined);
    assert.ok(!stored.includes("secret-gps"));
  }
});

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

test("an id that is not a profile id cannot reach outside the avatars folder", async (t) => {
  const { avatars } = await service(t);
  assert.throws(() => avatars.file("../secret"), /Profile not found/);
  assert.throws(() => avatars.file(""), /Profile not found/);
});

test("thumbnails come in fixed sizes and go away with the photo", async (t) => {
  const { dir, avatars } = await service(t);
  assert.equal(await avatars.thumbnail("sam", 128), null);
  await avatars.save("sam", await image("png"));
  const thumb = await avatars.thumbnail("sam", "100");
  assert.equal((await sharp(thumb).metadata()).width, 128);
  assert.ok(thumb.startsWith(path.join(dir, "sam")));
  assert.deepEqual([avatarSize("1"), avatarSize("9999"), avatarSize("abc"), avatarSize("256")], [64, 512, 128, 256]);
  await avatars.save("sam", await image("webp"));
  await assert.rejects(fs.access(thumb));
  await avatars.remove("sam");
  await assert.rejects(fs.access(path.join(dir, "sam")));
  await avatars.remove("sam");
});

test("a profile carries an avatar URL only once it has a photo", () => {
  assert.equal(sanitizeProfile({ id: "sam", name: "Sam" }).avatarUrl, null);
  assert.equal(sanitizeProfile({ id: "sam", name: "Sam", avatarVersion: "abc" }).avatarUrl, "/api/profiles/sam/avatar?s=128&v=abc");
  assert.equal(avatarUrl("sam", null), null);
});
