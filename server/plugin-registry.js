// SPDX-License-Identifier: AGPL-3.0-only
// Official community registry (docs/plugins.md, lot 3): index.json signed with Ed25519, each release pinned to a commit.
// Any failure is a refusal: the official registry has no "install anyway" path.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { COMMIT_SHA, stagePackage } from "./plugin-package.js";
import { REGISTRY_PUBLIC_KEY } from "./plugin-registry-key.js";

const fail = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode, code: "registry-invalid" });
const MAX_INDEX_BYTES = 5 * 1024 * 1024;
export const REGISTRY_INDEX_URL = "https://raw.githubusercontent.com/getnoyau/noyau-plugins/main/index.json";
// Only packages hosted by the Noyau organisation may use the reserved noyau- prefix.
export const OFFICIAL_SOURCE = /^https:\/\/github\.com\/getnoyau\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\.git)?$/;

async function download(url, fetchImpl, limit) {
  let response;
  try { response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(15_000) }); } catch { throw fail("Catalogue des plugins injoignable.", 502); }
  if (!response.ok) throw fail(`Catalogue des plugins indisponible (${response.status}).`, 502);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > limit) throw fail("Réponse du catalogue trop grande.", 502);
  return data;
}

// Downloads index.json and its detached signature; nothing is trusted before verifyRegistryIndex.
export async function fetchRegistryIndex({ url = REGISTRY_INDEX_URL, fetchImpl = fetch } = {}) {
  const [index, signature] = await Promise.all([download(url, fetchImpl, MAX_INDEX_BYTES), download(`${url}.sig`, fetchImpl, 1024)]);
  return { index, signature: signature.toString("utf8") };
}

// Public listing for the install screen: latest version of each plugin, as signed in the index.
export function registryListing(index) {
  return Object.entries(index.plugins).filter(([, entry]) => Array.isArray(entry?.versions) && entry.versions.length).map(([id, entry]) => {
    const latest = entry.versions.at(-1);
    return { id, name: String(entry.name || id).slice(0, 60), description: String(entry.description || "").slice(0, 300), repository: String(entry.repository || ""), version: String(latest.version), permissions: Array.isArray(latest.permissions) ? latest.permissions.map(String) : [] };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function registryKey(publicKey) {
  if (!publicKey) throw fail("Clé du registre non configurée : installation depuis le registre impossible.", 503);
  let key;
  try { key = typeof publicKey === "object" && publicKey.type ? publicKey : crypto.createPublicKey(publicKey); } catch { throw fail("Clé du registre illisible.", 503); }
  if (key.asymmetricKeyType !== "ed25519") throw fail("La clé du registre doit être Ed25519.", 503);
  return key;
}

// Verifies the detached signature over the exact bytes of index.json, then parses it.
export function verifyRegistryIndex(indexBytes, signature, { publicKey = REGISTRY_PUBLIC_KEY } = {}) {
  const key = registryKey(publicKey);
  const data = Buffer.isBuffer(indexBytes) ? indexBytes : Buffer.from(String(indexBytes ?? ""), "utf8");
  if (!data.length || data.length > MAX_INDEX_BYTES) throw fail("index.json du registre vide ou trop grand.");
  const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(String(signature ?? "").trim(), "base64");
  if (sig.length !== 64 || !crypto.verify(null, data, key, sig)) throw fail("Signature du registre invalide.");
  let index;
  try { index = JSON.parse(data.toString("utf8")); } catch { throw fail("index.json du registre illisible."); }
  if (!index || typeof index !== "object" || !index.plugins || typeof index.plugins !== "object") throw fail("index.json du registre mal formé.");
  return index;
}

// Release of a plugin: explicit version, or the last one listed. Requires an https Git source and a full commit hash.
export function registryRelease(index, id, version) {
  const versions = Object.hasOwn(index.plugins, id) ? index.plugins[id]?.versions : null;
  if (!Array.isArray(versions) || !versions.length) throw fail(`Plugin absent du registre : ${id}.`, 404);
  const release = version ? versions.find((item) => item?.version === version) : versions.at(-1);
  if (!release) throw fail(`Version absente du registre : ${id}@${version}.`, 404);
  const git = String(release.source?.git || "");
  const commit = String(release.source?.commit || "").toLowerCase();
  if (!/^https:\/\//i.test(git)) throw fail("Source Git du registre invalide.");
  if (!COMMIT_SHA.test(commit)) throw fail("Entrée du registre sans commit épinglé.");
  return { id, version: String(release.version), git, commit };
}

// Stages a registry plugin: signature first, then the pinned commit, then the manifest must match the entry.
export async function stageRegistryPlugin({ index, signature, id, version }, stagingDir, { publicKey = REGISTRY_PUBLIC_KEY, stage = stagePackage } = {}) {
  const release = registryRelease(verifyRegistryIndex(index, signature, { publicKey }), String(id || ""), version ? String(version) : "");
  const staged = await stage({ kind: "git", url: release.git, commit: release.commit }, stagingDir, { official: OFFICIAL_SOURCE.test(release.git) });
  if (staged.manifest?.id !== release.id || staged.manifest?.version !== release.version) {
    await fs.rm(staged.dir, { recursive: true, force: true });
    throw fail(`Le paquet ne correspond pas au registre (${release.id}@${release.version}).`);
  }
  return { ...staged, registry: { commit: release.commit, verified: true } };
}
