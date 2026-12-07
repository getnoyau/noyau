// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SCALE_STEPS, scaleFor } from "./root-scale.js";

test("wide windows scale up by steps, laptops and zoomed windows keep 1", () => {
  assert.equal(scaleFor(1280), 1);
  assert.equal(scaleFor(1919), 1);
  assert.equal(scaleFor(1920), 1.1);
  assert.equal(scaleFor(2560), 1.25);
  assert.equal(scaleFor(3840), 1.5);
  // A 4K window zoomed to 150 % by hand reports 2560 CSS px: only the 2560 step applies, the manual zoom stays.
  assert.equal(scaleFor(3840 / 1.5), 1.25);
});

test("the pre-paint boot script uses the same steps", () => {
  const boot = fs.readFileSync(new URL("../../public/theme-boot.js", import.meta.url), "utf8");
  for (const [min, scale] of SCALE_STEPS) assert.match(boot, new RegExp(`width >= ${min} \\? ${scale}`));
});
