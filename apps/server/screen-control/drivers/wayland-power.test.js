// SPDX-License-Identifier: AGPL-3.0-only
// The shell's objects are stand-ins here: nothing can shut anything down.
import test from "node:test";
import assert from "node:assert/strict";
import { powerChoice } from "./wayland/extension/noyau-screen@getnoyau/power.js";

const [OPENED, CLOSED, FADED_OUT] = [0, 1, 4];
const quickSettings = (isOpen, isPowerOpen) => ({ statusArea: { quickSettings: { menu: { isOpen }, _system: { _systemItem: { menu: { isOpen: isPowerOpen } } } } } });
const shell = (more = {}) => ({ modalCount: 0, endSessionDialog: { state: CLOSED }, panel: quickSettings(false, false), overview: { visible: false }, ...more });

test("the end of session dialog counts until it is gone", () => {
  for (const state of [OPENED, 2, 3, FADED_OUT]) assert.equal(powerChoice(shell({ modalCount: 1, endSessionDialog: { state } })), true, String(state));
  assert.throws(() => powerChoice({ modalCount: 1 }), /end of session/);
});
