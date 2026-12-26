// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { swallow } from "./observability.js";

export function validAccessToken(token) {
  return typeof token === "string" && token.trim().length > 0;
}

export async function loadAccessToken(file, environmentToken = "") {
  if (environmentToken) {
    if (!validAccessToken(environmentToken)) throw new Error("NOYAU_TOKEN cannot be empty.");
    return { token: environmentToken.trim(), rotated: false };
  }
  let current = "";
  try {
    current = (await fs.readFile(file, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await fs.chmod(file, 0o600).catch(swallow("access-token.chmod", { ignore: ["ENOENT"] }));
  if (validAccessToken(current)) return { token: current, rotated: false };
  const token = crypto.randomBytes(32).toString("base64url");
  await fs.writeFile(file, `${token}\n`, { mode: 0o600 });
  return { token, rotated: false };
}

// A generated key is 43 characters; one typed by hand may be short. Signed cookies and nya_ agent tokens are HMAC samples
// that members hold: signed with a short key, they let it be found offline.
export const STRONG_ACCESS_TOKEN_LENGTH = 32;

/** The signing key in use, or "" when a short master key has no valid separate key yet. Writes nothing. */
export async function readSigningSecret(file, accessToken) {
  if (String(accessToken || "").length >= STRONG_ACCESS_TOKEN_LENGTH) return accessToken;
  const current = (await fs.readFile(file, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; })).trim();
  return /^[A-Za-z0-9_-]{43}$/.test(current) ? current : "";
}

/** Key that signs sessions, agent tokens and known-device cookies: the master key when it is long, a separate random key otherwise. */
export async function loadSigningSecret(file, accessToken) {
  if (String(accessToken || "").length >= STRONG_ACCESS_TOKEN_LENGTH) return accessToken;
  const current = await readSigningSecret(file, accessToken);
  if (current) return current;
  const secret = crypto.randomBytes(32).toString("base64url");
  await fs.writeFile(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

export function sameWebSocketOrigin({ origin, host, secure }) {
  if (!origin || !host) return false;
  try {
    return new URL(origin).origin === `${secure ? "https" : "http"}://${host}`;
  } catch {
    return false;
  }
}

export function createLoginThrottle({ limit = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const failures = new Map();
  const running = new Map();
  return {
    // Waits while the checks already running could use up the attempts left, then holds a place until the returned function is called.
    async enter(key) {
      for (;;) {
        const slot = running.get(key);
        const failed = failures.get(key)?.count || 0;
        if (!slot || failed >= limit || failed + slot.count < limit) break;
        await new Promise((resolve) => slot.waiting.push(resolve));
      }
      const slot = running.get(key) || { count: 0, waiting: [] };
      slot.count += 1;
      running.set(key, slot);
      return () => {
        slot.count -= 1;
        if (!slot.count) running.delete(key);
        for (const resume of slot.waiting.splice(0)) resume();
      };
    },
    retryAfter(key, now = Date.now()) {
      const state = failures.get(key);
      if (!state || now - state.startedAt >= windowMs) {
        failures.delete(key);
        return 0;
      }
      return state.count >= limit ? Math.ceil((state.startedAt + windowMs - now) / 1000) : 0;
    },
    fail(key, now = Date.now()) {
      // Oldest window first (insertion order): expired keys never pile up.
      for (const [old, state] of failures) {
        if (now - state.startedAt < windowMs) break;
        failures.delete(old);
      }
      const state = failures.get(key);
      failures.set(key, state ? { ...state, count: state.count + 1 } : { count: 1, startedAt: now });
    },
    clear(key) {
      failures.delete(key);
    },
    get size() {
      return failures.size;
    },
  };
}

// One place in each throttle, always taken in the same order; the returned function gives them all back.
export async function enterThrottles(...entries) {
  const places = [];
  for (const [throttle, key] of entries) places.push(await throttle.enter(key));
  return () => { for (const leave of places) leave(); };
}

export const SESSION_MAX_AGE_SECONDS = 2 * 60 * 60; // 2 heures max
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;

const COMMON_WEAK_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "passwords",
  "qwertyuiop",
  "azertyuiop",
  "admin123",
  "adminadmin",
  "noyau123",
  "noyau2026",
  "motdepasse",
]);

export function checkPasswordStrength(password) {
  if (typeof password !== "string" || !password.trim()) {
    return { valid: false, score: 0, level: "empty", error: "Password required." };
  }
  const clean = password.trim();
  if (clean.length < 8) {
    return { valid: false, score: 1, level: "weak", error: "Password is too short (at least 8 characters)." };
  }
  if (/^(.)\1+$/.test(clean)) {
    return { valid: false, score: 1, level: "weak", error: "The password cannot consist of a single repeated character." };
  }
  if (COMMON_WEAK_PASSWORDS.has(clean.toLowerCase())) {
    return { valid: false, score: 1, level: "weak", error: "Password is too simple or too easy to guess." };
  }
  const hasLetters = /[a-zA-Z]/.test(clean);
  const hasDigits = /\d/.test(clean);
  const hasSymbols = /[^a-zA-Z0-9]/.test(clean);
  const hasLower = /[a-z]/.test(clean);
  const hasUpper = /[A-Z]/.test(clean);

  if (clean.length < 12 && (!hasLetters || (!hasDigits && !hasSymbols))) {
    return { valid: false, score: 1, level: "weak", error: "The password must combine letters with numbers or symbols, or be at least 12 characters long." };
  }

  let score = 2;
  if (clean.length >= 12) score += 1;
  if (hasLower && hasUpper) score += 1;
  if (hasDigits && hasSymbols) score += 1;

  const level = score >= 4 ? "strong" : "medium";
  return { valid: true, score, level, error: null };
}

export function validatePasswordStrength(password) {
  const check = checkPasswordStrength(password);
  if (!check.valid) {
    throw Object.assign(new Error(check.error), { statusCode: 400 });
  }
  return true;
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  if (typeof password !== "string" || !password) throw new Error("Invalid password.");
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  if (!password || !hash || !salt) return false;
  try {
    const candidateHash = crypto.scryptSync(String(password), salt, 32).toString("hex");
    const a = Buffer.from(candidateHash, "hex");
    const b = Buffer.from(hash, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Same check, computed in libuv's pool: a burst of connections no longer blocks the other requests. */
export async function verifyPasswordAsync(password, hash, salt) {
  if (!password || !hash || !salt) return false;
  try {
    const candidate = await new Promise((resolve, reject) => crypto.scrypt(String(password), salt, 32, (error, key) => error ? reject(error) : resolve(key)));
    const expected = Buffer.from(hash, "hex");
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

export function createSessionToken({ profileId, issuedAt = Date.now(), biometricDeviceId, passkeyId, sessionId }, secret) {
  if (!secret) throw new Error("Secret required for session token.");
  const payload = Buffer.from(JSON.stringify({ p: String(profileId || ""), i: issuedAt, ...(biometricDeviceId ? { b: biometricDeviceId } : {}), ...(passkeyId ? { k: passkeyId } : {}), ...(sessionId ? { s: sessionId } : {}) })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifySessionToken(token, secret, maxAgeMs = SESSION_MAX_AGE_MS, now = Date.now()) {
  if (typeof token !== "string" || !token.includes(".") || !secret) return null;
  const [payloadStr, signature] = token.split(".");
  if (!payloadStr || !signature) return null;
  const expectedSignature = crypto.createHmac("sha256", secret).update(payloadStr).digest("base64url");
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSignature);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payloadStr, "base64url").toString("utf8"));
    const issuedAt = Number(data.i);
    const profileId = String(data.p || "");
    if (!issuedAt || !profileId) return null;
    const age = now - issuedAt;
    if (age < 0 || age > maxAgeMs) return null;
    if (data.b !== undefined && (typeof data.b !== "string" || !/^[a-f0-9-]{36}$/.test(data.b))) return null;
    if (data.k !== undefined && (typeof data.k !== "string" || !/^[a-f0-9-]{36}$/.test(data.k))) return null;
    if (data.s !== undefined && (typeof data.s !== "string" || !/^[a-f0-9]{32}$/.test(data.s))) return null;
    return { profileId, issuedAt, ...(data.b ? { biometricDeviceId: data.b } : {}), ...(data.k ? { passkeyId: data.k } : {}), ...(data.s ? { sessionId: data.s } : {}) };
  } catch {
    return null;
  }
}
