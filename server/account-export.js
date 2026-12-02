// SPDX-License-Identifier: AGPL-3.0-only
// "Export my data": the signed-in person's own data, read through the same routes the app uses with their own credentials,
// so the export can hold nothing their account could not already read. Credentials and secrets are left out.
export const EXPORT_SOURCES = [
  ["profile", "/api/auth/session"],
  ["loginSessions", "/api/auth/sessions"],
  ["passkeys", "/api/auth/passkeys"],
  ["biometricDevices", "/api/auth/biometric/devices"],
  ["apiTokens", "/api/auth/api-tokens"],
  ["projects", "/api/projects"],
  ["agents", "/api/sessions"],
  ["todos", "/api/todos"],
  ["notes", "/api/notes"],
  ["reminders", "/api/reminders"],
  ["automations", "/api/automations"],
  ["calendarSubscriptions", "/api/calendar/subscriptions"],
  ["shares", "/api/shares"],
];
const SECRET_KEYS = new Set(["token", "rawtoken", "secret", "password", "passwordhash", "passwordsalt", "privatekey", "publickey", "credentialpublickey", "tokenhash", "hash", "salt", "cookie", "authorization"]);

export function withoutSecrets(value, depth = 0) {
  if (depth > 40) return null;
  if (Array.isArray(value)) return value.map((item) => withoutSecrets(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) if (!SECRET_KEYS.has(key.toLowerCase())) out[key] = withoutSecrets(item, depth + 1);
  return out;
}

export async function buildAccountExport(call, { now = new Date(), server = "" } = {}) {
  const data = {};
  for (const [name, path] of EXPORT_SOURCES) {
    try { data[name] = withoutSecrets(await call("GET", path)); }
    catch (error) { data[name] = { unavailable: String(error?.message || error).slice(0, 200) }; }
  }
  return { format: "noyau-account-export", version: 1, exportedAt: now.toISOString(), server, data };
}
