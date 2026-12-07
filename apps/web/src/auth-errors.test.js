// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { authError, connectionState, displayAddress } from "./auth-errors.js";
import { tr } from "./i18n.js";

test("refus du serveur : titre et conseil par code", () => {
  assert.equal(authError({ status: 403, body: { code: "profile-disabled" } }, { tr }).title, "Compte suspendu");
  assert.equal(authError({ status: 403, body: { code: "profile-pending" } }, { tr }).title, "Compte en attente de validation");
  assert.match(authError({ status: 401, body: { code: "invalid-credentials" } }, { tr }).detail, /majuscules/);
  assert.equal(authError({ status: 403, body: { code: "signup-closed" } }, { tr }).title, "Les inscriptions sont fermées.");
});

test("too many attempts: duration rounded to the minute", () => {
  assert.equal(authError({ status: 429, retryAfter: 600 }, { tr }).detail, "Réessaie dans 10 minutes.");
  assert.equal(authError({ status: 429, retryAfter: 20 }, { tr }).detail, "Réessaie dans une minute.");
  assert.equal(authError({ status: 429 }, { tr }).detail, "Réessaie dans une minute.");
});

test("network: silent server or device without network", () => {
  const down = authError({ status: 0, network: true }, { tr, host: "atlas.example:4242" });
  assert.equal(down.title, "Noyau ne répond pas");
  assert.match(down.detail, /atlas\.example:4242/);
  assert.equal(authError(new TypeError("Failed to fetch"), { tr, online: false }).title, "Pas de connexion réseau");
});

test("message du serveur, puis repli", () => {
  assert.deepEqual(authError({ message: "Lien expiré" }, { tr }), { title: "Lien expiré" });
  assert.deepEqual(authError({}, { tr, fallback: "Inscription impossible." }), { title: "Inscription impossible." });
  assert.equal(authError(null), null);
});

test("connection state and displayed address", () => {
  assert.equal(connectionState({ online: false }).kind, "network");
  assert.match(connectionState({ native: true }).lead, /WireGuard/);
  assert.doesNotMatch(connectionState({ native: true, store: true }).lead, /VPN|WireGuard/);
  assert.doesNotMatch(connectionState({}).lead, /WireGuard/);
  assert.equal(displayAddress("https://atlas.example:4242/"), "atlas.example:4242");
});
