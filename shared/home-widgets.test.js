// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { cleanAllowedWidgets, cleanHomeWidgets, effectiveHomeWidgets, HOME_WIDGETS_ON } from "./home-widgets.js";

test("nouveau profil : tout éteint ; profil existant sans choix : tout reste allumé", () => {
  assert.deepEqual(cleanHomeWidgets(undefined), { weather: false, sensors: false, resources: false });
  assert.deepEqual(cleanHomeWidgets(undefined, HOME_WIDGETS_ON), { weather: true, sensors: true, resources: true });
  assert.deepEqual(cleanHomeWidgets({ weather: true, sensors: "oui", gpu: true }), { weather: true, sensors: false, resources: false });
});

test("l'administrateur peut masquer un widget pour tous, sans allumer celui d'un profil", () => {
  assert.deepEqual(cleanAllowedWidgets(null), HOME_WIDGETS_ON);
  assert.deepEqual(effectiveHomeWidgets({ weather: true, sensors: true }, { sensors: false }), { weather: true, sensors: false, resources: false });
  assert.deepEqual(effectiveHomeWidgets({}, {}), { weather: false, sensors: false, resources: false });
});
