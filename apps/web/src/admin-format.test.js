// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { auditPhrase, deviceLabel, formatBytes, inviteLink, shareKindLabel, userStatus } from "./admin-format.js";
import { tr } from "./i18n.js";

test("bytes read like a file manager", () => {
  assert.equal(formatBytes(0, "fr-FR", tr), "0 o");
  assert.equal(formatBytes(1536, "fr-FR", tr), "1,5 Ko");
  assert.equal(formatBytes(25 * 1024 * 1024, "fr-FR", tr), "25 Mo");
  assert.equal(formatBytes(1536, "en-US", tr), "1.5 Ko");
});

test("status, links and labels", () => {
  assert.equal(userStatus({ disabled: true, invitation: {} }), "disabled");
  assert.equal(userStatus({ invitation: { expiresAt: 1 } }), "invited");
  assert.equal(userStatus({ invitation: { kind: "reset" }, hasPassword: true }), "reset");
  assert.equal(userStatus({ pending: true, hasPassword: true }), "pending");
  assert.equal(userStatus({ hasPassword: false }), "no-password");
  assert.equal(userStatus({ hasPassword: false, primary: true }), "active");
  assert.equal(inviteLink("https://noyau.local", "a+b"), "https://noyau.local/?invite=a%2Bb");
  assert.equal(shareKindLabel("files-folder", tr), "Dossier de Fichiers");
  assert.equal(shareKindLabel("note", tr), "Note");
  assert.equal(shareKindLabel("notebook", tr), "Carnet");
});

test("audit entries read as sentences", () => {
  const names = { alex: "Alex", sam: "Sam" };
  const nameOf = (id) => names[id] || id;
  assert.equal(auditPhrase({ action: "user.role", actorId: "alex", targetId: "sam", details: { to: "admin" } }, nameOf, tr), "Alex a nommé Sam administrateur");
  assert.equal(auditPhrase({ action: "user.remove", actorId: "alex", targetId: "kim", details: { name: "Kim" } }, nameOf, tr), "Alex a supprimé le compte Kim");
  assert.equal(auditPhrase({ action: "share.revoke", actorId: "alex", targetId: "*" }, nameOf, tr), "Alex a retiré tout le monde d'un partage");
  assert.equal(auditPhrase({ action: "user.sign-out", actorId: "alex", targetId: "sam" }, nameOf, tr), "Alex a déconnecté Sam de tous ses appareils");
  assert.equal(auditPhrase({ action: "user.approve", actorId: "alex", targetId: "sam" }, nameOf, tr), "Alex a validé l'inscription de Sam");
  assert.equal(auditPhrase({ action: "custom", actorId: "alex" }, nameOf, tr), "Alex · custom");
});

test("generic device names follow the interface language, old French labels included", () => {
  const fake = (key) => ({ "api.browser": "Navigateur", "common.unknown": "Inconnu", "api.noyauApp": "App Noyau" })[key];
  assert.equal(deviceLabel("Browser · Linux", fake), "Navigateur · Linux");
  assert.equal(deviceLabel("Navigateur", (key) => (key === "api.browser" ? "Browser" : key)), "Browser");
  assert.equal(deviceLabel("Unknown", fake), "Inconnu");
  assert.equal(deviceLabel("Firefox · macOS", fake), "Firefox · macOS");
});
