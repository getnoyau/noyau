// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { comparisonCode, commitment, envelopeKey, formatCode, fromBase64Url, generateKeyPair, importPublicKey, open, randomNonce, seal, transcriptHash, verifyCommitment } from "./wifi-pairing-protocol.js";
import { beginPairing, pollPairing } from "./wifi-pairing-phone.js";

const SPKI = "q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80=";

test("the commitment binds the server nonce, the certificate key and both public keys", async () => {
  const phone = await generateKeyPair();
  const server = await generateKeyPair();
  const serverNonce = randomNonce();
  const fields = { serverNonce, spki: SPKI, phoneKey: phone.publicKey, serverKey: server.publicKey };
  const c = await commitment(fields);
  assert.equal(await verifyCommitment({ commitment: c, ...fields }), true);
  assert.equal(await verifyCommitment({ commitment: c, ...fields, serverNonce: randomNonce() }), false, "a different Ns is rejected");
  assert.equal(await verifyCommitment({ commitment: c, ...fields, spki: "other" }), false, "another certificate is rejected");
  assert.equal(await verifyCommitment({ commitment: c, ...fields, phoneKey: server.publicKey }), false);
  assert.equal(await verifyCommitment({ commitment: "garbage", ...fields }), false);
});

test("the comparison code has six digits and depends on every input", async () => {
  const phone = await generateKeyPair();
  const server = await generateKeyPair();
  const base = { spki: SPKI, phoneKey: phone.publicKey, serverKey: server.publicKey, phoneNonce: randomNonce(), serverNonce: randomNonce() };
  const code = await comparisonCode(base);
  assert.match(code, /^\d{6}$/);
  assert.equal(await comparisonCode(base), code, "deterministic");
  assert.equal(formatCode("012345"), "012 345");
  const variants = await Promise.all([
    comparisonCode({ ...base, spki: "x" }), comparisonCode({ ...base, phoneNonce: randomNonce() }), comparisonCode({ ...base, serverNonce: randomNonce() }),
  ]);
  // A collision is possible (1 in 10^6); three at once would mean the input is ignored.
  assert.ok(variants.some((value) => value !== code));
});

test("codes are spread over the whole range", async () => {
  const phone = await generateKeyPair();
  const server = await generateKeyPair();
  const codes = new Set();
  for (let index = 0; index < 200; index += 1) codes.add(await comparisonCode({ spki: SPKI, phoneKey: phone.publicKey, serverKey: server.publicKey, phoneNonce: randomNonce(), serverNonce: randomNonce() }));
  assert.ok(codes.size > 195);
});

test("only the phone key that fed the transcript opens the sealed token", async () => {
  const phone = await generateKeyPair();
  const server = await generateKeyPair();
  const intruder = await generateKeyPair();
  const transcript = await transcriptHash({ pairingId: "p", spki: SPKI, phoneKey: phone.publicKey, serverKey: server.publicKey, phoneNonce: randomNonce(), serverNonce: randomNonce() });
  const sealed = await seal(await envelopeKey({ privateKey: server.privateKey, peerKey: phone.publicKey, transcript }), { token: "secret-token" });
  assert.deepEqual(await open(await envelopeKey({ privateKey: phone.privateKey, peerKey: server.publicKey, transcript }), sealed), { token: "secret-token" });
  await assert.rejects(open(await envelopeKey({ privateKey: intruder.privateKey, peerKey: server.publicKey, transcript }), sealed));
  await assert.rejects(open(await envelopeKey({ privateKey: phone.privateKey, peerKey: server.publicKey, transcript: new Uint8Array(32) }), sealed));
});

test("public keys must be uncompressed P-256 points", async () => {
  await assert.rejects(importPublicKey("abc"));
  await assert.rejects(importPublicKey(Buffer.alloc(65, 4).toString("base64url")));
  assert.throws(() => fromBase64Url("a+b"));
  assert.ok(await importPublicKey((await generateKeyPair()).publicKey));
});

test("the phone aborts when the server changes Ns after seeing Np", async () => {
  const server = await generateKeyPair();
  let phoneKey;
  const serverNonce = randomNonce();
  const call = async (path, body) => {
    if (path === "/api/pairing/start") { phoneKey = body.phoneKey; return { status: 200, spki: SPKI, body: { pairingId: "p", serverKey: server.publicKey, commitment: await commitment({ serverNonce, spki: SPKI, phoneKey, serverKey: server.publicKey }) } }; }
    return { status: 200, spki: SPKI, body: { serverNonce: randomNonce() } };
  };
  await assert.rejects(beginPairing({ call, device: "Pixel" }), { code: "commitment" });
});

test("the phone aborts when the certificate changes between steps", async () => {
  const server = await generateKeyPair();
  const serverNonce = randomNonce();
  const call = async (path, body) => (path === "/api/pairing/start"
    ? { status: 200, spki: SPKI, body: { pairingId: "p", serverKey: server.publicKey, commitment: await commitment({ serverNonce, spki: SPKI, phoneKey: body.phoneKey, serverKey: server.publicKey }) } }
    : { status: 200, spki: "other", body: { serverNonce } });
  await assert.rejects(beginPairing({ call, device: "Pixel" }), { code: "spki-changed" });
  await assert.rejects(pollPairing({ call: async () => ({ status: 200, spki: "other", body: { state: "pending" } }), pairing: { pairingId: "p", spki: SPKI } }), { code: "spki-changed" });
});
