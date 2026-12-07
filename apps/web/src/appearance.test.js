// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accentFor, luminance, normalizeAppearance, resolveTheme } from "./appearance.js";

test("system mode follows the device, keeping the chosen dark theme", () => {
  const system = { mode: "system" };
  assert.equal(resolveTheme("moving-castle", system, true), "moving-castle");
  assert.equal(resolveTheme("light", system, true), "noyau");
  assert.equal(resolveTheme("moving-castle", system, false), "light");
  assert.equal(resolveTheme("moving-castle", { mode: "theme" }, false), "moving-castle");
});

test("appearance is normalized and the accent stays readable on light", () => {
  assert.deepEqual(normalizeAppearance({ accent: "#ABCDEF", density: "huge", font: "mono" }), { mode: "theme", accent: "#abcdef", density: "comfortable", font: "mono", threadWidth: "comfort", threadText: "default", persona: "developer" });
  assert.equal(normalizeAppearance({ threadWidth: "wide", threadText: "large" }).threadWidth, "wide");
  assert.equal(normalizeAppearance({ threadText: "huge" }).threadText, "default");
  assert.equal(normalizeAppearance({ persona: "builder" }).persona, "builder");
  assert.equal(normalizeAppearance({ persona: "hacker" }).persona, "developer");
  assert.equal(accentFor("nope", "noyau"), null);
  assert.deepEqual(accentFor("#b8ff5e", "noyau"), { color: "#b8ff5e", contrast: "#0a0d0c" });
  const light = accentFor("#b8ff5e", "light");
  assert.ok(luminance(light.color) <= 0.3);
  assert.equal(light.contrast, "#ffffff");
  assert.equal(accentFor("#3f7d12", "light").color, "#3f7d12");
});
