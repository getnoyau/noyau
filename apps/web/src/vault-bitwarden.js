// SPDX-License-Identifier: AGPL-3.0-only
// Bitwarden "Bitwarden (json)" unencrypted import file, built in the browser from revealed values.
// Nothing here talks to Bitwarden: the founder imports the file in their own web vault.
export const BITWARDEN_SERVER = "https://vault.bitwarden.com";
export const BITWARDEN_SERVER_KEY = "noyau:vault:bitwarden-server";
const TYPE = { login: 1, note: 2 };
const HIDDEN_FIELD = 1;
// Names the vault editor and imports give the main password (the editor's default is French).
const PASSWORD_NAME = /^(mot de passe|password|passwd|pass|pwd|mdp|passwort|kennwort|contraseña|contrasena)$/i;

const uuid = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;

// entry: a vault entry (service, username, url, notes); values: { secretName: value } of its filled secrets.
export function bitwardenItem(entry, values = {}) {
  const names = Object.keys(values).filter((name) => values[name] !== undefined && values[name] !== null && values[name] !== "");
  const passwordName = names.find((name) => PASSWORD_NAME.test(name.trim()));
  const fields = names.filter((name) => name !== passwordName).map((name) => ({ name, value: String(values[name]), type: HIDDEN_FIELD, linkedId: null }));
  const isLogin = Boolean(passwordName || entry.username || entry.url);
  const base = { id: uuid(), organizationId: null, folderId: null, reprompt: 0, name: entry.service || "Noyau", notes: entry.notes || null, favorite: false, fields, collectionIds: null };
  if (!isLogin) return { ...base, type: TYPE.note, secureNote: { type: 0 } };
  const uri = entry.url ? (/^[a-z][a-z0-9+.-]*:/i.test(entry.url) ? entry.url : `https://${entry.url}`) : "";
  return {
    ...base, type: TYPE.login,
    login: { uris: uri ? [{ match: null, uri }] : [], username: entry.username || null, password: passwordName ? String(values[passwordName]) : null, totp: null, fido2Credentials: [] },
  };
}

export const bitwardenExport = (items) => ({ encrypted: false, folders: [], items });

const slug = (text) => String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "vault";
export const bitwardenFileName = (name) => `bitwarden-${slug(name)}.json`;

// "vault.bitwarden.eu", "https://pw.example.com/" or a pasted ".../#/vault" link -> https origin + path.
export function normalizeBitwardenServer(value) {
  const raw = String(value || "").trim();
  if (!raw) return BITWARDEN_SERVER;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return BITWARDEN_SERVER;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch { return BITWARDEN_SERVER; }
}

export const bitwardenImportUrl = (server) => `${normalizeBitwardenServer(server)}/#/tools/import`;
