// SPDX-License-Identifier: AGPL-3.0-only
// Phone side of Wi-Fi pairing. `call(path, body)` posts JSON over TLS and returns { status, body, spki }, where spki is
// the server key pin measured by the native TLS stack (never by the server's own words).
import { comparisonCode, envelopeKey, generateKeyPair, open, randomNonce, transcriptHash, verifyCommitment } from "./wifi-pairing-protocol.js";

export class PhonePairingError extends Error {
  constructor(code, message, status = 0) { super(message); this.code = code; this.status = status; }
}

const failure = (answer) => new PhonePairingError(answer.body?.code || "server", answer.body?.error || "Le serveur a refusé la connexion.", answer.status);

// Waiting screen: true once the computer opened its window. Does not spend the server's start attempts.
export async function pairingWindowOpen({ call }) {
  const answer = await call("/api/pairing/ready", {});
  if (answer.status !== 200) throw failure(answer);
  return answer.body?.open === true;
}

export async function beginPairing({ call, device }) {
  const keys = await generateKeyPair();
  const started = await call("/api/pairing/start", { phoneKey: keys.publicKey, device });
  if (started.status !== 200) throw failure(started);
  const spki = started.spki;
  if (!spki) throw new PhonePairingError("no-spki", "Empreinte du certificat introuvable.");
  const { pairingId, commitment, serverKey } = started.body || {};
  const phoneNonce = randomNonce();
  const revealed = await call("/api/pairing/reveal", { pairingId, phoneNonce });
  if (revealed.status !== 200) throw failure(revealed);
  if (revealed.spki !== spki) throw new PhonePairingError("spki-changed", "Le certificat du serveur a changé pendant la connexion.");
  const serverNonce = revealed.body?.serverNonce;
  // A server (or a relay in the middle) that changes its nonce after seeing ours is caught here.
  if (!(await verifyCommitment({ commitment, serverNonce, spki, phoneKey: keys.publicKey, serverKey }))) {
    throw new PhonePairingError("commitment", "Réponse du serveur incohérente : connexion interrompue par sécurité.");
  }
  const code = await comparisonCode({ spki, phoneKey: keys.publicKey, serverKey, phoneNonce, serverNonce });
  const transcript = await transcriptHash({ pairingId, spki, phoneKey: keys.publicKey, serverKey, phoneNonce, serverNonce });
  const key = await envelopeKey({ privateKey: keys.privateKey, peerKey: serverKey, transcript });
  return { pairingId, spki, code, key };
}

// One poll: "pending", "refused", "expired", or "approved" with { token, profile, expiresAt }.
export async function pollPairing({ call, pairing }) {
  const answer = await call("/api/pairing/poll", { pairingId: pairing.pairingId });
  if (answer.status !== 200) throw failure(answer);
  if (answer.spki !== pairing.spki) throw new PhonePairingError("spki-changed", "Le certificat du serveur a changé pendant la connexion.");
  const state = answer.body?.state;
  if (state !== "approved") return { state: ["pending", "refused"].includes(state) ? state : "expired" };
  try {
    return { state, ...(await open(pairing.key, answer.body.envelope)) };
  } catch {
    throw new PhonePairingError("envelope", "Jeton illisible : connexion interrompue par sécurité.");
  }
}
