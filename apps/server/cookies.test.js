// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { parseCookies } from "./cookies.js";

test("parseCookies cannot touch the object prototype", () => {
  const cookies = parseCookies("__proto__=polluted; constructor=x");
  assert.equal(({}).polluted, undefined);
  assert.equal(cookies.__proto__, "polluted");
});
