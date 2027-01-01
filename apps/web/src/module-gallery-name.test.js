// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { galleryVideoName } from "./module-gallery-name.js";

test("a downloaded gallery video is named after its title, safe for every file system", () => {
  assert.equal(galleryVideoName("Is it me or the rhythm exercise?", "upload:1.mp4"), "Is it me or the rhythm exercise.mp4");
  assert.equal(galleryVideoName("Mini animation de Noël", "upload:1.webm"), "Mini animation de Noël.webm");
  assert.equal(galleryVideoName("../a/b", "videos/a.MP4"), "a b.mp4");
  assert.equal(galleryVideoName("", ""), "video.mp4");
});
