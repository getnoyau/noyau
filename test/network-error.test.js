// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { friendlyNetworkError, isNetworkFailure } from "../src/network-error.js";

test("reconnaît les erreurs réseau brutes des navigateurs", () => {
  for (const message of ["NetworkError when attempting to fetch resource.", "Failed to fetch", "Load failed"]) assert.equal(isNetworkFailure(new TypeError(message)), true, message);
  assert.equal(isNetworkFailure(Object.assign(new Error("Erreur 500"), { status: 500 })), false);
  assert.equal(isNetworkFailure(new Error("Nom déjà pris")), false);
});

test("remplace le message brut par une explication", () => {
  const raw = new TypeError("NetworkError when attempting to fetch resource.");
  const online = friendlyNetworkError(raw, undefined, true);
  assert.match(online.message, /ne répond pas/);
  assert.equal(online.network, true);
  assert.equal(online.cause, raw);
  assert.match(friendlyNetworkError(raw, undefined, false).message, /Pas de connexion/);
});
