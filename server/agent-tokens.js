// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

// Jeton d'agent : lié à une session, donc au compte qui la possède. Dérivé de la clé maître (stable entre redémarrages),
// sans stockage : supprimer l'agent, désactiver le compte ou retirer le droit « agents » le coupe à la requête suivante.
const PREFIX = "nya_";

function signature(secret, sessionId) {
  return crypto.createHmac("sha256", String(secret)).update(`noyau-agent:${sessionId}`).digest("base64url");
}

export function agentToken(secret, sessionId) {
  return `${PREFIX}${sessionId}.${signature(secret, sessionId)}`;
}

export function isAgentToken(token) {
  return typeof token === "string" && token.startsWith(PREFIX);
}

// Renvoie l'id de session si la signature est bonne, sinon null.
export function agentTokenSession(secret, token) {
  if (!isAgentToken(token)) return null;
  const match = token.slice(PREFIX.length).match(/^([a-zA-Z0-9_-]{1,80})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return null;
  const expected = Buffer.from(signature(secret, match[1]));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? match[1] : null;
}
