// SPDX-License-Identifier: AGPL-3.0-only
// Noyau Connect, app side: a changed machine key is trusted only after the user retyped the start of its fingerprint, and the
// consent to run without end-to-end encryption expires.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { beforeEach, test } from "node:test";
import { keyFingerprint } from "../shared/noyau-home-protocol.js";
import { localFingerprint } from "../server/noyau-home.js";

const memory = new Map();
globalThis.localStorage = { getItem: (key) => (memory.has(key) ? memory.get(key) : null), setItem: (key, value) => memory.set(key, String(value)), removeItem: (key) => memory.delete(key) };
const { PLAIN_TTL, allowPlain, fingerprintMatches, pinHomeKey, pinnedHomeKey, plainAllowed, trustHomeKey } = await import("../src/noyau-home-e2e.js");

const ORIGIN = "https://maison.home.getnoyau.com";
const newKey = () => crypto.generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x;
beforeEach(() => memory.clear());

test("nouvelle clé : épinglée seulement si le début de son empreinte est recopié, et exactement cette clé", async () => {
  const old = newKey(); const presented = newKey();
  pinHomeKey(ORIGIN, old);
  const fingerprint = await keyFingerprint(presented);
  assert.equal(await trustHomeKey(ORIGIN, presented, ""), false);
  assert.equal(await trustHomeKey(ORIGIN, presented, (await keyFingerprint(old)).slice(0, 9)), false);
  assert.equal(await trustHomeKey(ORIGIN, presented, fingerprint.slice(0, 4)), false, "4 characters are not enough");
  assert.equal(pinnedHomeKey(ORIGIN), old, "a refused attempt keeps the old pin (no first-use trust of whatever comes next)");
  assert.equal(await trustHomeKey(ORIGIN, presented, fingerprint.slice(0, 9).toLowerCase()), true);
  assert.equal(pinnedHomeKey(ORIGIN), presented);
  assert.equal(await trustHomeKey(ORIGIN, "pas-une-clé", "XXXXXXXX"), false);
  assert.equal(fingerprintMatches("ABCD EF01 2345", "abcdef01"), true);
  assert.equal(fingerprintMatches("", ""), false);
});

test("empreinte affichée sur la machine : calculée localement, même format que dans l'app", async () => {
  const key = newKey();
  assert.equal(localFingerprint(key), await keyFingerprint(key));
});

test("texte clair : le consentement expire après 24 h, un ancien consentement permanent ne vaut plus", () => {
  const now = Date.now();
  allowPlain(ORIGIN, true, now);
  assert.equal(plainAllowed(ORIGIN, now + 1000), true);
  assert.equal(plainAllowed(ORIGIN, now + PLAIN_TTL + 1), false);
  allowPlain(ORIGIN, false);
  assert.equal(plainAllowed(ORIGIN, now), false);
  localStorage.setItem("noyau:home-plain", JSON.stringify({ [ORIGIN]: true }));
  assert.equal(plainAllowed(ORIGIN), false);
});
