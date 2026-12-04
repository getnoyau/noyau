// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { friendlyNetworkError, isNetworkFailure } from "../apps/web/src/network-error.js";
import { tr } from "../apps/web/src/i18n.js";

test("recognizes raw browser network errors", () => {
  for (const message of ["NetworkError when attempting to fetch resource.", "Failed to fetch", "Load failed"]) assert.equal(isNetworkFailure(new TypeError(message)), true, message);
  assert.equal(isNetworkFailure(Object.assign(new Error("Erreur 500"), { status: 500 })), false);
  assert.equal(isNetworkFailure(new Error("Nom déjà pris")), false);
});

test("replaces the raw message with an explanation", () => {
  const raw = new TypeError("NetworkError when attempting to fetch resource.");
  const online = friendlyNetworkError(raw, tr, true);
  assert.match(online.message, /ne répond pas/);
  assert.equal(online.network, true);
  assert.equal(online.cause, raw);
  assert.match(friendlyNetworkError(raw, tr, false).message, /Pas de connexion/);
});
