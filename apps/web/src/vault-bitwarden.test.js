// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { BITWARDEN_SERVER, bitwardenExport, bitwardenFileName, bitwardenImportUrl, bitwardenItem, normalizeBitwardenServer } from "./vault-bitwarden.js";

test("a login entry becomes a Bitwarden login item; other values become hidden custom fields", () => {
  const item = bitwardenItem({ service: "GitHub", username: "alex@example.test", url: "github.com", notes: "work account" }, { "mot de passe": "Fake-pass-1", "api token": "ghp_fake" });
  assert.equal(item.type, 1);
  assert.equal(item.name, "GitHub");
  assert.equal(item.notes, "work account");
  assert.deepEqual(item.login, { uris: [{ match: null, uri: "https://github.com" }], username: "alex@example.test", password: "Fake-pass-1", totp: null, fido2Credentials: [] });
  assert.deepEqual(item.fields, [{ name: "api token", value: "ghp_fake", type: 1, linkedId: null }]);
  assert.equal(item.folderId, null);
  assert.equal(item.secureNote, undefined);
  assert.match(item.id, /\S/);
});

test("an entry with neither password, login nor URL becomes a secure note; empty values are left out", () => {
  const item = bitwardenItem({ service: "Stripe keys", username: "", url: "", notes: "" }, { "secret key": "sk_fake", "publishable key": "", unset: undefined });
  assert.equal(item.type, 2);
  assert.deepEqual(item.secureNote, { type: 0 });
  assert.equal(item.login, undefined);
  assert.equal(item.notes, null);
  assert.deepEqual(item.fields.map((field) => field.name), ["secret key"]);
});

test("a login without a password-named value keeps every value as a field", () => {
  const item = bitwardenItem({ service: "AWS", username: "ops", url: "https://aws.amazon.com/console" }, { "access key": "AKIAFAKE" });
  assert.equal(item.type, 1);
  assert.equal(item.login.password, null);
  assert.equal(item.login.uris[0].uri, "https://aws.amazon.com/console");
  assert.equal(item.fields.length, 1);
});

test("the file has the shape Bitwarden's unencrypted JSON importer reads", () => {
  const file = JSON.parse(JSON.stringify(bitwardenExport([bitwardenItem({ service: "A", username: "a" }, { password: "x" })])));
  assert.equal(file.encrypted, false);
  assert.deepEqual(file.folders, []);
  assert.equal(file.items.length, 1);
  for (const key of ["id", "organizationId", "folderId", "type", "reprompt", "name", "notes", "favorite", "fields", "login", "collectionIds"]) assert.ok(key in file.items[0], key);
});

test("file names and server addresses", () => {
  assert.equal(bitwardenFileName("Google Cloud (prod) é"), "bitwarden-google-cloud-prod-e.json");
  assert.equal(bitwardenFileName(""), "bitwarden-vault.json");
  assert.equal(normalizeBitwardenServer(""), BITWARDEN_SERVER);
  assert.equal(normalizeBitwardenServer("vault.bitwarden.eu"), "https://vault.bitwarden.eu");
  assert.equal(normalizeBitwardenServer("https://pw.example.test/bw/#/vault"), "https://pw.example.test/bw");
  assert.equal(normalizeBitwardenServer("javascript:alert(1)"), BITWARDEN_SERVER);
  assert.equal(bitwardenImportUrl(), "https://vault.bitwarden.com/#/tools/import");
  assert.equal(bitwardenImportUrl("https://vault.bitwarden.eu/"), "https://vault.bitwarden.eu/#/tools/import");
});
