// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { forgetNativeCredentials, rememberSessionToken, sessionToken } from "./session-token.js";

const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) }; };

test("native sign-out forgets the bearer token and this server's Noyau Connect cookies only", () => {
  const storage = memory();
  rememberSessionToken("signed-token", storage, true);
  storage.setItem("noyau:home-cookies", JSON.stringify({ "https://n1.home.example": [{ name: "noyau_session" }], "https://n2.home.example": [{ name: "other" }] }));
  assert.equal(sessionToken(storage, true), "signed-token");
  forgetNativeCredentials("https://n1.home.example/app", storage);
  assert.equal(sessionToken(storage, true), null);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem("noyau:home-cookies"))), ["https://n2.home.example"]);
});
