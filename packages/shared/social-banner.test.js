// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { NETWORKS } from "./social-account.js";
import { composeAvatar, composeBanner, contentBox, contrast, palette, taglineFrom, VARIANTS } from "./social-banner.js";

const LOGO = "data:image/svg+xml;base64,PHN2Zy8+";

test("every variant keeps its text readable on its base", () => {
  for (const variant of VARIANTS) for (const accent of ["#b8ff5e", "#1d4ed8", "#ff0055", "#777777"]) {
    const colors = palette({ accent }, variant);
    assert.ok(contrast(colors.ink, colors.base) >= 7, `${variant} ${accent} name`);
    assert.ok(contrast(colors.muted, colors.base) >= 4.5, `${variant} ${accent} tagline`);
  }
});

test("the content box stays inside the safe area and clear of the avatar over the banner", () => {
  for (const [network, spec] of Object.entries(NETWORKS)) {
    if (!spec.banner) continue;
    const box = contentBox(spec.banner);
    const safe = spec.banner.safe;
    assert.ok(box.x >= (spec.banner.width - safe.width) / 2 && box.x + box.width <= (spec.banner.width + safe.width) / 2, network);
    if (spec.banner.overlap) assert.ok(box.x > spec.banner.overlap.x + spec.banner.overlap.width, `${network} avatar overlap`);
  }
});

test("a banner is an SVG at the exact size, escaped, and the same seed draws the same one", () => {
  const spec = NETWORKS.x.banner;
  const svg = composeBanner({ spec, brand: "Rock & <Roll>", tagline: "Rockets for everyone. More.", logo: LOGO, variant: 1, seed: 4 });
  assert.match(svg, /^<svg [^>]*width="1500" height="500"/);
  assert.match(svg, /Rock &amp; &lt;Roll&gt;/);
  assert.match(svg, />Rockets for everyone</);
  assert.equal(svg, composeBanner({ spec, brand: "Rock & <Roll>", tagline: "Rockets for everyone. More.", logo: LOGO, variant: 1, seed: 4 }));
  assert.notEqual(svg, composeBanner({ spec, brand: "Rock & <Roll>", tagline: "Rockets for everyone. More.", logo: LOGO, variant: 1, seed: 5 }));
  assert.match(composeAvatar({ spec: NETWORKS.instagram.avatar, logo: LOGO, framed: true }), /clip-path/, "a framed logo is cut to a disc");
});

test("the tagline is the bio's first sentence, cut at a word", () => {
  assert.equal(taglineFrom("Ship faster. Then rest."), "Ship faster");
  assert.equal(taglineFrom("word ".repeat(30), 20), "word word word…");
  assert.equal(taglineFrom(""), "");
});
test("a picture made for the account replaces the drawn background, veiled, with the logo and name kept", () => {
  const spec = { width: 1500, height: 500 };
  const svg = composeBanner({ spec, brand: "Acme", logo: "data:image/png;base64,AA", backdrop: "data:image/jpeg;base64,BB" });
  assert.match(svg, /href="data:image\/jpeg;base64,BB"[^>]*slice/);
  assert.match(svg, /fill-opacity="0.55"/);
  assert.match(svg, />Acme<\/text>/);
  assert.doesNotMatch(svg, /feTurbulence/);
  assert.match(composeAvatar({ spec, logo: "data:image/png;base64,AA", backdrop: "data:image/jpeg;base64,BB", variant: 2 }), /fill-opacity="0.45"/);
});
