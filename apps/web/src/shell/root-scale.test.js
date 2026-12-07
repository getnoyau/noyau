// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SCALE_STEPS, isChromium, scaleFor } from "./root-scale.js";

test("wide windows scale up by steps, laptops and zoomed windows keep 1", () => {
  assert.equal(scaleFor(1280), 1);
  assert.equal(scaleFor(1920), 1);
  assert.equal(scaleFor(2200), 1.1);
  assert.equal(scaleFor(2560), 1.25);
  assert.equal(scaleFor(3840), 1.5);
  // A 4K window zoomed to 150 % by hand reports 2560 CSS px: only the 2560 step applies, the manual zoom stays.
  assert.equal(scaleFor(3840 / 1.5), 1.25);
});

test("the pre-paint boot script uses the same steps", () => {
  const boot = fs.readFileSync(new URL("../../public/theme-boot.js", import.meta.url), "utf8");
  for (const [min, scale] of SCALE_STEPS) assert.match(boot, new RegExp(`width >= ${min} \\? ${scale}`));
});

test("only Chromium engines scale: their zoom reporting is what the patches correct", () => {
  assert.equal(isChromium({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36" }), true);
  assert.equal(isChromium({ userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Noyau/0.305.7 Chrome/140.0 Electron/38.0 Safari/537.36" }), true);
  assert.equal(isChromium({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0 Safari/537.36" }), true);
  assert.equal(isChromium({ userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" }), false);
  assert.equal(isChromium({ userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15" }), false);
});
