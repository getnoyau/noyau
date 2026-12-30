// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";

const b64 = (buffer) => isoBase64URL.fromBuffer(new Uint8Array(buffer));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest();

// Software authenticator: real P-256 key, real signatures, controllable flags and counter.
export function softAuthenticator({ origin, rpID }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = crypto.randomBytes(32);
  const state = { counter: 0, uv: true, origin, rpID };
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, isoBase64URL.toBuffer(jwk.x)], [-3, isoBase64URL.toBuffer(jwk.y)]]));
  const authData = (attested) => {
    const flags = 0x01 | (state.uv ? 0x04 : 0) | (attested ? 0x40 : 0);
    const counter = Buffer.alloc(4); counter.writeUInt32BE(state.counter);
    const parts = [sha256(state.rpID), Buffer.from([flags]), counter];
    if (attested) { const length = Buffer.alloc(2); length.writeUInt16BE(credentialId.length); parts.push(Buffer.alloc(16), length, credentialId, Buffer.from(cose)); }
    return Buffer.concat(parts);
  };
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: state.origin, crossOrigin: false }));
  return {
    state,
    id: b64(credentialId),
    create(options) {
      const attestationObject = isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authData(true))]]));
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform", response: { clientDataJSON: b64(clientData("webauthn.create", options.challenge)), attestationObject: b64(attestationObject), transports: ["internal"] } };
    },
    get(options) {
      state.counter += 1;
      const data = authData(false); const client = clientData("webauthn.get", options.challenge);
      const signature = crypto.sign("sha256", Buffer.concat([data, sha256(client)]), privateKey);
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform", response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature) } };
    },
  };
}
