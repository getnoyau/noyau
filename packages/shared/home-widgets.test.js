// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { cleanAllowedWidgets, cleanHomeWidgets, effectiveHomeWidgets, HOME_WIDGETS_ON } from "./home-widgets.js";

test("new profile: all off; existing profile without a choice: all stays on", () => {
  assert.deepEqual(cleanHomeWidgets(undefined), { weather: false, sensors: false, resources: false });
  assert.deepEqual(cleanHomeWidgets(undefined, HOME_WIDGETS_ON), { weather: true, sensors: true, resources: true });
  assert.deepEqual(cleanHomeWidgets({ weather: true, sensors: "oui", gpu: true }), { weather: true, sensors: false, resources: false });
});

test("the administrator can hide a widget for everyone, without turning on a profile's one", () => {
  assert.deepEqual(cleanAllowedWidgets(null), HOME_WIDGETS_ON);
  assert.deepEqual(effectiveHomeWidgets({ weather: true, sensors: true }, { sensors: false }), { weather: true, sensors: false, resources: false });
  assert.deepEqual(effectiveHomeWidgets({}, {}), { weather: false, sensors: false, resources: false });
});
