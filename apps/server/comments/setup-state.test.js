// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_LIFE_MS, setupOf } from "./setup-state.js";

const NOW = Date.parse("2026-12-26T09:00:00Z");
const HOUR = 3_600_000;
const check = (extra = {}) => ({ at: NOW - HOUR, handle: "acme", outcome: "match", seen: "acme", inSwitcher: false, ...extra });
const sender = (extra = {}) => ({ connected: true, handle: "acme", updatedAt: NOW - HOUR, ...extra });
const setup = (settings, extra = {}) => setupOf({ network: "instagram", settings, runStatus: "active", now: NOW, ...extra });

test("ready is impossible without a recent check in every mode where something leaves or is typed without the person", () => {
  for (const mode of ["tap", "auto", "browser", "browserAuto"]) {
    for (const own of [false, true]) {
      const settings = own ? { ownAnswersOn: true, handle: "acme", ownMode: mode } : { isOn: true, handle: "acme", mode };
      for (const when of [null, NOW - CHECK_LIFE_MS]) {
        const setupState = setup({ ...settings, ...(when ? { accountCheck: check({ at: when }) } : {}) }, { sender: sender({ updatedAt: when }) });
        assert.equal(setupState.state, "todo", `${mode} own=${own} ${when}`);
      }
    }
  }
});
