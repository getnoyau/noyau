// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { decryptBytes, decryptRsa, decryptString, deriveMasterKey, splitKey, stretchKey, transferError } from "./bitwarden-crypto.js";
import { recordFromItem } from "./bitwarden.js";

// One-way pull from a self-hosted Bitwarden server (Vaultwarden): the master password and session tokens live
// for one request only; nothing about the remote account is stored. Writing back is deliberately unsupported
// (see docs/vault-import-export.md).
const TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const DEVICE_TYPE_LINUX_CLI = 25;

// Server JSON uses PascalCase (Bitwarden) or camelCase (Vaultwarden, newer Bitwarden): read both.
const camel = (value) => {
  if (Array.isArray(value)) return value.map(camel);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.charAt(0).toLowerCase() + key.slice(1), camel(item)]));
};

export function serverBase(raw) {
  let url;
  try { url = new URL(String(raw || "").trim()); } catch { throw transferError("Enter the server address, for example https://vault.example.com."); }
  if (url.protocol !== "https:") throw transferError("The Bitwarden server must use https.");
  if (url.username || url.password || url.search || url.hash) throw transferError("Enter the server address only, without credentials or query.");
  return url.href.replace(/\/+$/, "");
}

async function call(fetchImpl, url, init) {
  let response;
  try { response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw transferError("The Bitwarden server could not be reached.", 502); }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_RESPONSE_BYTES) throw transferError("The Bitwarden server answer is too large.", 502);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw transferError("The Bitwarden server answer is too large.", 502);
  let json = null;
  try { json = text ? camel(JSON.parse(text)) : null; } catch {}
  return { status: response.status, json };
}

function loginError(json) {
  const providers = json?.twoFactorProviders2 || json?.twoFactorProviders;
  if (providers) {
    const list = Array.isArray(providers) ? providers.map(String) : Object.keys(providers);
    if (!list.includes("0")) throw transferError("This account uses a two-step method other than an authenticator app: add an authenticator app in Bitwarden to pull from Noyau.", 400);
    throw transferError("Enter the 6-digit code from your authenticator app.", 422, "totp");
  }
  const message = String(json?.errorModel?.message || json?.error_description || "");
  if (/captcha/i.test(message)) throw transferError("This server asks for a captcha: pulling works with self-hosted Vaultwarden, not bitwarden.com.", 400);
  if (/new device|device verification/i.test(message)) throw transferError("The server asks to verify this new device by e-mail: approve it, then try again.", 400);
  throw transferError("The Bitwarden server refused the e-mail or master password.", 403);
}

export async function pullFromBitwardenServer({ serverUrl, email, password, totpCode = "", deviceId, fetchImpl = fetch }) {
  const base = serverBase(serverUrl);
  const login = String(email || "").trim().toLowerCase();
  if (!login || !password) throw transferError("E-mail and master password are required.");
  const json = { "Content-Type": "application/json", Accept: "application/json" };
  let prelogin = await call(fetchImpl, `${base}/identity/accounts/prelogin`, { method: "POST", headers: json, body: JSON.stringify({ email: login }) });
  if (prelogin.status === 404) prelogin = await call(fetchImpl, `${base}/api/accounts/prelogin`, { method: "POST", headers: json, body: JSON.stringify({ email: login }) });
  if (prelogin.status !== 200 || !prelogin.json) throw transferError("This address does not answer like a Bitwarden server.", 502);
  const masterKey = await deriveMasterKey(password, login, { kdfType: prelogin.json.kdf, kdfIterations: prelogin.json.kdfIterations, kdfMemory: prelogin.json.kdfMemory, kdfParallelism: prelogin.json.kdfParallelism });
  const hash = await new Promise((resolve, reject) => crypto.pbkdf2(masterKey, Buffer.from(String(password).normalize("NFC")), 1, 32, "sha256", (error, key) => error ? reject(error) : resolve(key.toString("base64"))));
  const form = new URLSearchParams({ grant_type: "password", username: login, password: hash, scope: "api offline_access", client_id: "cli", deviceType: String(DEVICE_TYPE_LINUX_CLI), deviceIdentifier: deviceId || crypto.randomUUID(), deviceName: "Noyau" });
  if (totpCode) { form.set("twoFactorToken", String(totpCode).replace(/\s+/g, "")); form.set("twoFactorProvider", "0"); form.set("twoFactorRemember", "0"); }
  const token = await call(fetchImpl, `${base}/identity/connect/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "Auth-Email": Buffer.from(login).toString("base64url") }, body: form.toString() });
  if (token.status !== 200 || !token.json?.access_token) loginError(token.json);
  let userKey;
  try { userKey = splitKey(decryptBytes(token.json.key, stretchKey(masterKey))); }
  catch { throw transferError("Could not open the account key: the server answered with an unsupported key format.", 502); }
  const sync = await call(fetchImpl, `${base}/api/sync?excludeDomains=true`, { headers: { Authorization: `Bearer ${token.json.access_token}`, Accept: "application/json" } });
  if (sync.status !== 200 || !sync.json) throw transferError("The Bitwarden server did not return the vault.", 502);
  return recordsFromSync(sync.json, userKey);
}

// Decrypts a /api/sync answer: personal items with the user key, shared items with their organization key.
export function recordsFromSync(sync, userKey) {
  const orgKeys = new Map();
  const privateKey = sync.profile?.privateKey ? (() => { try { return decryptBytes(sync.profile.privateKey, userKey); } catch { return null; } })() : null;
  for (const org of sync.profile?.organizations || []) {
    if (!org.key || !privateKey) continue;
    try { orgKeys.set(org.id, splitKey(decryptRsa(org.key, privateKey))); } catch {}
  }
  const open = (value, key) => (value ? decryptString(value, key) : "");
  const folders = new Map();
  for (const folder of sync.folders || []) { try { folders.set(folder.id, open(folder.name, userKey)); } catch {} }
  const records = [];
  let skipped = 0;
  for (const cipher of sync.ciphers || []) {
    if (cipher.deletedDate) { skipped += 1; continue; }
    try {
      let key = cipher.organizationId ? orgKeys.get(cipher.organizationId) : userKey;
      if (!key) { skipped += 1; continue; }
      if (cipher.key) key = splitKey(decryptBytes(cipher.key, key));
      const login = cipher.login ? { username: open(cipher.login.username, key), password: open(cipher.login.password, key), totp: open(cipher.login.totp, key), uris: (cipher.login.uris || []).map((uri) => ({ uri: open(uri.uri, key) })) } : null;
      const decryptAll = (object) => object && Object.fromEntries(Object.entries(object).map(([name, value]) => [name, typeof value === "string" && /^2\./.test(value) ? open(value, key) : value]));
      const item = { type: cipher.type, name: open(cipher.name, key), notes: open(cipher.notes, key), folderId: cipher.folderId, login, card: decryptAll(cipher.card), identity: decryptAll(cipher.identity), sshKey: decryptAll(cipher.sshKey), fields: (cipher.fields || []).map((field) => ({ type: field.type, name: open(field.name, key), value: open(field.value, key) })) };
      const record = recordFromItem(item, folders);
      if (record) records.push(record); else skipped += 1;
    } catch { skipped += 1; }
  }
  return { records, skipped };
}
