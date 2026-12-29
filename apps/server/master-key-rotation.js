// SPDX-License-Identifier: AGPL-3.0-only
// Replaces the master access key with a strong one and carries over everything derived from it, so nothing but the
// open sessions breaks: the sealed stores listed below, biometric and passkey stamps. Run with the service stopped.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { automationSecretKey } from "./automations.js";
import { BiometricAuthService } from "./biometric-auth.js";
import { linearSecretKey } from "./linear-client.js";
import { linkedEnvironmentsSecretKey } from "./linked-environments.js";
import { mcpOAuthSecretKey } from "./mcp-oauth-gateway.js";
import { oneNoteSecretKey } from "./onenote.js";
import { PasskeyService } from "./passkey-auth.js";
import { readSigningSecret, STRONG_ACCESS_TOKEN_LENGTH } from "./security.js";
import { writePrivate } from "./secret-box.js";
import { open, seal } from "./vault.js";
import { swallow } from "./observability.js";

export const VAULT_NAME = "NOYAU_ACCESS_TOKEN";

/**
 * Every file sealed with the access key or the signing key. `fields` hold a sealed box: anything else found there is
 * damaged and counted as such. A store missing here is lost at the next rotation; master-key-uses.test.js looks for them.
 * @type {{ file: string, report: string, label: string, repair: string, fields: string[], key: (secrets: { access: string, signing: string }) => any }[]}
 */
export const SEALED_STORES = [
  { file: "automations.json", report: "automations", label: "automation secrets", repair: "create the webhook address or its secret again", fields: ["pathBox", "box"], key: ({ access }) => automationSecretKey(access) },
  { file: "onenote-sync.json", report: "onenote", label: "OneNote tokens", repair: "connect OneNote again", fields: ["token", "secret"], key: ({ access }) => oneNoteSecretKey(access) },
  { file: "linear-accounts.json", report: "linear", label: "Linear keys", repair: "connect Linear again", fields: ["sealedKey"], key: ({ signing }) => linearSecretKey(signing) },
  { file: "linked-environments.json", report: "linkedEnvironments", label: "linked machine tokens", repair: "enter the token of the linked machine again", fields: ["sealedToken"], key: ({ signing }) => linkedEnvironmentsSecretKey(signing) },
  { file: "mcp-oauth-tokens.json", report: "mcpOauth", label: "remote MCP sign-ins", repair: "sign in to the MCP server again", fields: ["sealed"], key: ({ signing }) => mcpOAuthSecretKey(signing) },
];

const isBox = (value) => value && typeof value === "object" && !Array.isArray(value) && ["iv", "tag", "ct"].every((key) => typeof value[key] === "string") && Object.keys(value).length === 3;

// Every sealed box anywhere in the document: the stores grow new fields, a list of paths would go stale.
function resealAll(document, fields, oldKey, newKey, counts) {
  const walk = (value, name = "") => {
    if (value && fields.includes(name) && !isBox(value)) { counts.unreadable++; return value; }
    if (Array.isArray(value)) return value.map((item) => walk(item));
    if (!value || typeof value !== "object") return value;
    if (isBox(value)) {
      let plain;
      try { plain = open(oldKey, value); } catch { counts.unreadable++; return value; }
      counts.resealed++;
      return seal(newKey, plain);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, key)]));
  };
  return walk(document);
}

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw new Error(`${path.basename(file)} illisible : ${error.message}`); }
}

// Stamps tie a device or passkey to the password it was approved with; one that is valid with the old key stays valid.
function restamp(document, Service, file, profiles, oldKey, newKey, counts) {
  const before = new Service({ file, profiles, secret: oldKey });
  const after = new Service({ file, profiles, secret: newKey });
  return Object.fromEntries(Object.entries(document).map(([id, entry]) => {
    if (!entry || typeof entry !== "object" || !entry.profileId || entry.stamp !== before.stamp(entry.profileId)) { counts.stale++; return [id, entry]; }
    counts.restamped++;
    return [id, { ...entry, stamp: after.stamp(entry.profileId) }];
  }));
}

export const generateMasterKey = () => crypto.randomBytes(32).toString("base64url");

/**
 * Plans and, unless dryRun, applies the rotation. The new key is never returned or logged: it goes to the vault
 * (storeInVault) and to <dataDir>/access-token. Every file it changes is first copied to a 0700 backup folder.
 */
export async function rotateMasterKey({ dataDir, newKey = generateMasterKey(), storeInVault = null, dryRun = false, now = () => new Date(), write = writePrivate }) {
  if (String(newKey).length < STRONG_ACCESS_TOKEN_LENGTH) throw new Error(`The new key must be at least ${STRONG_ACCESS_TOKEN_LENGTH} characters long.`);
  const keyFile = path.join(dataDir, "access-token");
  const oldKey = (await fs.readFile(keyFile, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; })).trim();
  if (!oldKey) throw new Error("There is no access key in the data directory to replace.");
  if (oldKey === newKey) throw new Error("The new key is identical to the old one.");
  const profiles = (await readJson(path.join(dataDir, "profiles.json"))) || {};
  const profileView = { get: (id) => (Object.hasOwn(profiles, id) ? profiles[id] : null) };
  const report = { ...Object.fromEntries(SEALED_STORES.map((store) => [store.report, { resealed: 0, unreadable: 0 }])), biometric: { restamped: 0, stale: 0 }, passkeys: { restamped: 0, stale: 0 }, signingKeyRetired: false };
  const writes = [];
  const plan = async (name, transform) => {
    const file = path.join(dataDir, name);
    const document = await readJson(file);
    if (document) writes.push({ file, content: `${JSON.stringify(transform(document, file), null, 2)}\n` });
  };
  const signingFile = path.join(dataDir, "signing-key");
  const oldSecrets = { access: oldKey, signing: await readSigningSecret(signingFile, oldKey) };
  for (const store of SEALED_STORES) {
    // The new key is long enough to sign on its own. Without the old signing key nothing opens, and it is counted as such.
    await plan(store.file, (document) => resealAll(document, store.fields, store.key(oldSecrets), store.key({ access: newKey, signing: newKey }), report[store.report]));
  }
  await plan("biometric-devices.json", (document, file) => restamp(document, BiometricAuthService, file, profileView, oldKey, newKey, report.biometric));
  await plan("passkeys.json", (document, file) => restamp(document, PasskeyService, file, profileView, oldKey, newKey, report.passkeys));
  const signingExists = await fs.access(signingFile).then(() => true, () => false);
  report.signingKeyRetired = signingExists;
  if (dryRun) return { ...report, dryRun: true };

  const backup = path.join(dataDir, `key-rotation-${now().toISOString().replace(/[:.]/g, "-")}`);
  await fs.mkdir(backup, { recursive: false, mode: 0o700 });
  const touched = [keyFile, ...writes.map((write) => write.file), ...(signingExists ? [signingFile] : [])];
  for (const file of touched) await fs.copyFile(file, path.join(backup, path.basename(file)));
  await Promise.all(touched.map((file) => fs.chmod(path.join(backup, path.basename(file)), 0o600)));
  // The vault first: if it refuses, nothing on disk has changed yet.
  if (storeInVault) await storeInVault(newKey);
  try {
    for (const { file, content } of writes) await write(file, content);
    await write(keyFile, `${newKey}\n`);
    // Signing falls back to the master key once it is long enough: the separate key would only lie around.
    if (signingExists) await fs.rm(signingFile);
  } catch (error) {
    for (const file of touched) await fs.copyFile(path.join(backup, path.basename(file)), file).catch(swallow("master-key.rollback.restore"));
    if (storeInVault) await storeInVault(oldKey).catch(swallow("master-key.rollback.vault"));
    throw new Error(`Key rotation canceled; files restored from ${path.basename(backup)}: ${error.message}`);
  }
  return { ...report, backup };
}

const plural = (count, one, many) => (count === 1 ? one : many);

/** What the script prints. The backup may only be deleted when every sealed value was carried over. */
export function rotationSummary(report, { backupName = "" } = {}) {
  const line = (label, { resealed = 0, restamped = 0, unreadable = 0, stale = 0 }) => `- ${label}: ${resealed + restamped} carried over${stale ? `, ${stale} already invalid left as is` : ""}${unreadable ? `, ${unreadable} NOT carried over` : ""}`;
  const lost = SEALED_STORES.filter((store) => report[store.report].unreadable);
  const total = lost.reduce((sum, store) => sum + report[store.report].unreadable, 0);
  const lines = [...SEALED_STORES.map((store) => line(store.label, report[store.report])), line("biometric devices", report.biometric), line("passkeys", report.passkeys)];
  if (report.signingKeyRetired) lines.push(`- separate signing key (signing-key) ${report.dryRun ? "to be removed" : "removed"}: sessions are signed by the new key`);
  if (lost.length) {
    lines.push(`${total} stored ${plural(total, "value does", "values do")} not open with the current key and ${report.dryRun ? "would stay" : plural(total, "was", "were")} left as ${plural(total, "it is", "they are")}:`);
    for (const store of lost) lines.push(`- ${store.label}, ${report[store.report].unreadable} in ${store.file}: ${store.repair}`);
  }
  if (report.dryRun) return lines;
  lines.push(lost.length
    ? `Keep the backup of the old files, ${backupName}: it holds the old keys, and not everything was carried over.`
    : `Backup of the old files: ${backupName} (delete once Noyau is verified).`);
  return lines;
}
