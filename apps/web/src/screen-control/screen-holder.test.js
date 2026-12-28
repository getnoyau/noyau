// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { turnOf } from "./screen-holder.js";

test("a turn on the screen is one agent's screen session: a new one brings the pill back", () => {
  assert.equal(turnOf(null), "");
  assert.equal(turnOf({ sessionId: "a", since: 5 }), "a:5");
  assert.notEqual(turnOf({ sessionId: "a", since: 6 }), turnOf({ sessionId: "a", since: 5 }));
});
