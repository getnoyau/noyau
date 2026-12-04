// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

// Agent token: tied to a session, hence to the account that owns it. Derived from the master key (stable across restarts),
// with no storage: deleting the agent, disabling the account or removing the "agents" right cuts it off on the next request.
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

// Returns the session id if the signature is valid, otherwise null.
export function agentTokenSession(secret, token) {
  if (!isAgentToken(token)) return null;
  const match = token.slice(PREFIX.length).match(/^([a-zA-Z0-9_-]{1,80})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return null;
  const expected = Buffer.from(signature(secret, match[1]));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? match[1] : null;
}
