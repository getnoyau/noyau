// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { CookieJar } from "../shared/noyau-home-e2e-channel.js";
import { E2E_PATH, createClientHello, e2eSupported, finishClientHandshake, isE2ePath, respondToClientHello } from "../shared/noyau-home-e2e.js";
import { base64url } from "../shared/noyau-home-protocol.js";

function identity() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "jwk" }).x;
  return { publicKey: raw, sign: (bytes) => crypto.sign(null, Buffer.from(bytes), privateKey) };
}
async function handshake(server = identity(), { pinnedKey = server.publicKey, tamperReply } = {}) {
  const { hello, state } = await createClientHello();
  const { reply, session: serverSession } = await respondToClientHello(hello, { identityKey: server.publicKey, sign: server.sign });
  const finished = await finishClientHandshake(state, tamperReply ? tamperReply(reply.slice()) : reply, { pinnedKey });
  return { client: finished.session, server: serverSession, finished };
}
const text = (value) => new TextEncoder().encode(value);
const read = (bytes) => new TextDecoder().decode(bytes);

test("e2e : poignée de main, chiffrement dans les deux sens, empreinte de l'identité", async () => {
  assert.equal(await e2eSupported(), true);
  const server = identity();
  const { client, server: peer, finished } = await handshake(server);
  assert.equal(finished.identity, server.publicKey);
  assert.match(finished.fingerprint, /\S/);
  const record = await client.seal(text("bonjour"));
  assert.equal(record[0], 3);
  assert.equal(read(record).includes("bonjour"), false);
  assert.equal(read(await peer.open(record)), "bonjour");
  assert.equal(read(await client.open(await peer.seal(text("réponse")))), "réponse");
  // Same plaintext twice: different records (counter nonce).
  assert.notDeepEqual(await client.seal(text("x")), await client.seal(text("x")));
});

test("e2e : premier usage sans clé épinglée, puis clé différente refusée", async () => {
  const { finished } = await handshake(identity(), { pinnedKey: "" });
  assert.match(finished.identity, /^[A-Za-z0-9_-]{43}$/);
  await assert.rejects(handshake(identity(), { pinnedKey: identity().publicKey }), (error) => error.code === "key-mismatch");
  // The new key travels with the refusal, so the app can show its fingerprint for comparison.
  const machine = identity();
  await assert.rejects(handshake(machine, { pinnedKey: identity().publicKey }), (error) => error.presentedKey === machine.publicKey);
});

test("e2e : signature invalide ou clé éphémère substituée par le relais", async () => {
  // The relay swaps the server ephemeral key for its own: the signature no longer matches the transcript.
  await assert.rejects(handshake(identity(), { tamperReply: (reply) => { reply.set(crypto.randomBytes(32), 2); return reply; } }), (error) => error.code === "bad-signature");
  await assert.rejects(handshake(identity(), { tamperReply: (reply) => { reply[100] ^= 1; return reply; } }), (error) => error.code === "bad-signature");
  // Relay impersonates the instance with its own identity: refused by the pin.
  const relay = identity(); const real = identity();
  const { hello, state } = await createClientHello();
  const { reply } = await respondToClientHello(hello, { identityKey: relay.publicKey, sign: relay.sign });
  await assert.rejects(finishClientHandshake(state, reply, { pinnedKey: real.publicKey }), (error) => error.code === "key-mismatch");
  // Wrong signing key for the announced identity.
  const { hello: hello2, state: state2 } = await createClientHello();
  const { reply: forged } = await respondToClientHello(hello2, { identityKey: real.publicKey, sign: relay.sign });
  await assert.rejects(finishClientHandshake(state2, forged, { pinnedKey: real.publicKey }), (error) => error.code === "bad-signature");
});

test("e2e : messages de poignée de main malformés, version inconnue, point de petit ordre", async () => {
  const server = identity();
  await assert.rejects(respondToClientHello(new Uint8Array(10), { identityKey: server.publicKey, sign: server.sign }), (error) => error.code === "protocol");
  const { hello, state } = await createClientHello();
  const future = hello.slice(); future[1] = 9;
  await assert.rejects(respondToClientHello(future, { identityKey: server.publicKey, sign: server.sign }), (error) => error.code === "version");
  const zero = hello.slice(); zero.fill(0, 2, 34);
  await assert.rejects(respondToClientHello(zero, { identityKey: server.publicKey, sign: server.sign }), (error) => error.code === "protocol");
  await assert.rejects(finishClientHandshake(state, new Uint8Array(130), { pinnedKey: "" }), (error) => error.code === "protocol");
});

test("e2e : enregistrement altéré, rejoué, réordonné ou supprimé : le canal se ferme", async () => {
  const tampered = await handshake();
  const record = await tampered.client.seal(text("a"));
  record[record.length - 1] ^= 1;
  await assert.rejects(tampered.server.open(record), (error) => error.code === "decrypt");
  // One failure breaks the session for good, even for a valid record afterwards.
  await assert.rejects(tampered.server.open(await tampered.client.seal(text("b"))), (error) => error.code === "closed");

  const replay = await handshake();
  const first = await replay.client.seal(text("1"));
  assert.equal(read(await replay.server.open(first)), "1");
  await assert.rejects(replay.server.open(first), (error) => error.code === "decrypt");

  const reorder = await handshake();
  const one = await reorder.client.seal(text("1")); const two = await reorder.client.seal(text("2"));
  await assert.rejects(reorder.server.open(two), (error) => error.code === "decrypt");
  assert.ok(one);

  // A record from one direction cannot be reflected back to its sender.
  const reflect = await handshake();
  await assert.rejects(reflect.client.open(await reflect.client.seal(text("echo"))), (error) => error.code === "decrypt");

  // Keys of another session (another handshake with the same instance) do not open the record.
  const server = identity();
  const left = await handshake(server); const right = await handshake(server);
  await assert.rejects(right.server.open(await left.client.seal(text("x"))), (error) => error.code === "decrypt");
});

test("e2e : chemin réservé et pot de cookies hôte-seul", () => {
  assert.equal(isE2ePath(E2E_PATH), true); assert.equal(isE2ePath(`${E2E_PATH}?x=1`), true); assert.equal(isE2ePath("/ws/terminal/a"), false);
  let saved = null;
  const jar = new CookieJar({ save: (cookies) => { saved = cookies; } });
  jar.store(["sid=abc; Path=/; HttpOnly; Secure; SameSite=Lax", "api=1; Path=/api", "old=1; Max-Age=0"]);
  assert.equal(jar.header("/"), "sid=abc");
  assert.equal(jar.header("/api/x"), "sid=abc; api=1");
  assert.equal(saved.length, 2);
  jar.store(["sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]);
  assert.equal(jar.header("/"), "");
  assert.equal(new CookieJar({ load: () => saved }).header("/api"), "api=1");
  assert.equal(base64url(new Uint8Array([255])), "_w");
});
