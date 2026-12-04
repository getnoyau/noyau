// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { parseCookies } from "./cookies.js";

test("parseCookies skips malformed pairs instead of throwing", () => {
  assert.doesNotThrow(() => parseCookies("a=%"));
  assert.deepEqual({ ...parseCookies("a=%; noyau_session=abc%3D; %=x; b") }, { noyau_session: "abc=" });
  assert.deepEqual({ ...parseCookies("x=1=2") }, { x: "1=2" });
  assert.deepEqual({ ...parseCookies(undefined) }, {});
});

test("parseCookies cannot touch the object prototype", () => {
  const cookies = parseCookies("__proto__=polluted; constructor=x");
  assert.equal(({}).polluted, undefined);
  assert.equal(cookies.__proto__, "polluted");
});
