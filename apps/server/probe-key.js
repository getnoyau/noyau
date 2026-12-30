// SPDX-License-Identifier: AGPL-3.0-only
// Lets `noyau expose check` read the public probe from outside: a short-lived proof made from the access key, never the key.
import crypto from "node:crypto";

export const PROBE_KEY_HEADER = "x-noyau-probe";
const LIFETIME_MS = 2 * 60_000;
const sign = (secret, at) => crypto.createHmac("sha256", String(secret)).update(`exposure-probe:${at}`).digest("base64url");

export const createProbeKey = (secret, now = Date.now()) => `${now}.${sign(secret, now)}`;
export function probeKeyMatches(secret, value, now = Date.now()) {
  const [at, proof] = String(value || "").split(".");
  if (!/^\d+$/.test(at) || !proof || Math.abs(now - Number(at)) > LIFETIME_MS) return false;
  const expected = Buffer.from(sign(secret, at)); const given = Buffer.from(proof);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
