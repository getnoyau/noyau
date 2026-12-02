// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyError, withFriendlyErrors } from "./friendly-error.js";

test("erreurs brutes traduites, messages français gardés", () => {
  assert.match(friendlyError(new Error("connect ECONNREFUSED 127.0.0.1:11434")), /ne répond pas/);
  assert.match(friendlyError(new Error("getaddrinfo ENOTFOUND ollama.local")), /Adresse introuvable/);
  assert.match(friendlyError(new TypeError("Failed to fetch")), /Impossible de joindre/);
  assert.match(friendlyError(Object.assign(new Error("Erreur 502"), { status: 502 })), /problème/);
  assert.match(friendlyError(Object.assign(new Error("Cannot read properties of undefined"), { status: 500 })), /problème/);
  assert.equal(friendlyError(new Error("Utilisateur introuvable.")), "Utilisateur introuvable.");
  assert.match(friendlyError(null), /erreur est survenue/);
});

test("withFriendlyErrors garde le statut", async () => {
  const api = withFriendlyErrors(async () => { throw Object.assign(new Error("connect ECONNREFUSED ::1:8080"), { status: 502 }); });
  await assert.rejects(api("/x"), (error) => error.status === 502 && /ne répond pas/.test(error.message));
});
