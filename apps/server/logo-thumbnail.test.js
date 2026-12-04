// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { logoThumbnail } from "./logo-thumbnail.js";

const png = () => sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } }).png().toBuffer();

test("a confined logo thumbnail reads only a regular file under its roots", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-logo-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const outside = path.join(root, "outside");
  const thumbs = path.join(root, "thumbs");
  await fs.mkdir(project);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(project, "logo.png"), await png());
  await fs.writeFile(path.join(outside, "private.png"), await png());
  await fs.symlink(path.join(outside, "private.png"), path.join(project, "link.png"));
  assert.ok(await logoThumbnail(path.join(project, "logo.png"), thumbs, { roots: [project] }));
  assert.equal(await logoThumbnail(path.join(project, "link.png"), thumbs, { roots: [project] }), null);
  assert.equal(await logoThumbnail(path.join(outside, "private.png"), thumbs, { roots: [project] }), null);
});
