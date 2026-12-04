// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyError, withFriendlyErrors } from "./friendly-error.js";
import { tr } from "../i18n.js";

test("raw errors are translated, Noyau messages are kept", () => {
  assert.match(friendlyError(new Error("connect ECONNREFUSED 127.0.0.1:11434"), tr), /ne répond pas/);
  assert.match(friendlyError(new Error("getaddrinfo ENOTFOUND ollama.local"), tr), /Adresse introuvable/);
  assert.match(friendlyError(new TypeError("Failed to fetch"), tr), /Impossible de joindre/);
  assert.match(friendlyError(Object.assign(new Error("Erreur 502"), { status: 502 }), tr), /problème/);
  assert.match(friendlyError(Object.assign(new Error("Cannot read properties of undefined"), { status: 500 }), tr), /problème/);
  assert.equal(friendlyError(new Error("Utilisateur introuvable."), tr), "Utilisateur introuvable.");
  assert.equal(friendlyError(Object.assign(new Error("Agent introuvable."), { body: { messageKey: "api.agentNotFound" } }), tr), "Agent introuvable.");
  assert.match(friendlyError(new Error("connect ECONNREFUSED ::1")), /not responding/);
  assert.match(friendlyError(null, tr), /erreur est survenue/);
});

test("withFriendlyErrors keeps the status", async () => {
  const api = withFriendlyErrors(async () => { throw Object.assign(new Error("connect ECONNREFUSED ::1:8080"), { status: 502 }); }, tr);
  await assert.rejects(api("/x"), (error) => error.status === 502 && /ne répond pas/.test(error.message));
});
