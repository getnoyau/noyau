// SPDX-License-Identifier: AGPL-3.0-only
// Official community registry (docs/plugins.md): index.json signed with Ed25519, each release pinned to a commit.
// Any verification failure is a hard refusal; the official registry has no "install anyway" fallback.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { COMMIT_SHA, stagePackage } from "./package.js";

// Ed25519 public key (SPKI PEM) of getnoyau/noyau-plugins; private half lives in the founder's vault and CI secret.
export const REGISTRY_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEALiDCw9sz1/6dnkIxY2nmDwf7p+Swi4b0Kvg2DApLi94=
-----END PUBLIC KEY-----`;

export const OFFICIAL_SOURCE = /^https:\/\/github\.com\/getnoyau\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\.git)?$/;
const MAX_INDEX_BYTES = 5 * 1024 * 1024;
const REGISTRY_INDEX_URL = "https://raw.githubusercontent.com/getnoyau/noyau-plugins/main/index.json";

const fail = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode, code: "registry-invalid" });

async function download(url, fetchImpl, limitBytes) {
  let response;
  try {
    response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw fail("Catalogue des plugins injoignable.", 502);
  }
  if (!response.ok) throw fail(`Plugin catalog unavailable (${response.status}).`, 502);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > limitBytes) throw fail("Catalog response too large.", 502);
  return data;
}

// Downloads index.json and its detached signature; nothing is trusted before verifyRegistryIndex.
export async function fetchRegistryIndex({ url = REGISTRY_INDEX_URL, fetchImpl = fetch } = {}) {
  const [index, signature] = await Promise.all([
    download(url, fetchImpl, MAX_INDEX_BYTES),
    download(`${url}.sig`, fetchImpl, 1024),
  ]);
  return { index, signature: signature.toString("utf8") };
}

const strings = (value, max = 20) => (Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, max).map((item) => item.slice(0, 60)) : []);
const isoDate = (value) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
// What the latest release adds (counts per contribution kind) and its SVG icon, both derived from its manifest by the registry check.
const counts = (value) => (value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).filter(([key, count]) => /^[a-zA-Z]{1,30}$/.test(key) && Number.isInteger(count) && count > 0).slice(0, 20).map(([key, count]) => [key, Math.min(count, 1000)]))
  : {});
const svgIcon = (value) => (typeof value === "string" && value.startsWith("<svg") && value.length <= 16_384 ? value : null);

// Public listing for the catalog: latest version of each plugin and its release history, as signed in the index.
export function registryListing(index) {
  return Object.entries(index.plugins)
    .filter(([, entry]) => Array.isArray(entry?.versions) && entry.versions.length)
    .map(([id, entry]) => {
      const latest = entry.versions.at(-1);
      return {
        id,
        name: String(entry.name || id).slice(0, 60),
        description: String(entry.description || "").slice(0, 300),
        repository: String(entry.repository || ""),
        categories: strings(entry.categories, 8),
        maintainers: strings(entry.maintainers, 8),
        version: String(latest.version),
        license: typeof latest.license === "string" ? latest.license.slice(0, 60) : "",
        noyau: typeof latest.noyau === "string" ? latest.noyau.slice(0, 60) : "",
        publishedAt: isoDate(latest.publishedAt),
        permissions: strings(latest.permissions, 60),
        contributes: counts(latest.contributes),
        icon: svgIcon(latest.icon),
        versions: entry.versions.filter((item) => item?.version).slice(-20).reverse().map((item) => ({ version: String(item.version).slice(0, 40), publishedAt: isoDate(item.publishedAt) })),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function parseRegistryKey(publicKey) {
  if (!publicKey) throw fail("Registry key not configured: cannot install from registry.", 503);
  let key;
  try {
    key = typeof publicKey === "object" && publicKey.type ? publicKey : crypto.createPublicKey(publicKey);
  } catch {
    throw fail("Unreadable registry key.", 503);
  }
  if (key.asymmetricKeyType !== "ed25519") throw fail("Registry key must be Ed25519.", 503);
  return key;
}

// Verifies the detached signature over the exact bytes of index.json before parsing JSON.
export function verifyRegistryIndex(indexBytes, signature, { publicKey = REGISTRY_PUBLIC_KEY } = {}) {
  const key = parseRegistryKey(publicKey);
  const data = Buffer.isBuffer(indexBytes) ? indexBytes : Buffer.from(String(indexBytes ?? ""), "utf8");
  if (!data.length || data.length > MAX_INDEX_BYTES) throw fail("index.json du registre vide ou trop grand.");
  const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(String(signature ?? "").trim(), "base64");
  if (sig.length !== 64 || !crypto.verify(null, data, key, sig)) throw fail("Invalid registry signature.");
  let index;
  try {
    index = JSON.parse(data.toString("utf8"));
  } catch {
    throw fail("index.json du registre illisible.");
  }
  if (!index || typeof index !== "object" || !index.plugins || typeof index.plugins !== "object") {
    throw fail("Malformed registry index.json.");
  }
  return index;
}

// Resolves an explicit version or latest release; requires an https Git source and full commit hash.
export function registryRelease(index, id, version) {
  const versions = Object.hasOwn(index.plugins, id) ? index.plugins[id]?.versions : null;
  if (!Array.isArray(versions) || !versions.length) throw fail(`Plugin absent du registre : ${id}.`, 404);
  const release = version ? versions.find((item) => item?.version === version) : versions.at(-1);
  if (!release) throw fail(`Version absente du registre : ${id}@${version}.`, 404);
  const git = String(release.source?.git || "");
  const commit = String(release.source?.commit || "").toLowerCase();
  if (!/^https:\/\//i.test(git)) throw fail("Invalid registry Git source.");
  if (!COMMIT_SHA.test(commit)) throw fail("Registry entry has no pinned commit.");
  return { id, version: String(release.version), git, commit };
}

// Stages a registry plugin: verify signature first, fetch pinned commit, then ensure manifest matches index.
export async function stageRegistryPlugin({ index, signature, id, version }, stagingDir, { publicKey = REGISTRY_PUBLIC_KEY, stage = stagePackage } = {}) {
  const release = registryRelease(verifyRegistryIndex(index, signature, { publicKey }), String(id || ""), version ? String(version) : "");
  const staged = await stage({ kind: "git", url: release.git, commit: release.commit }, stagingDir, { official: OFFICIAL_SOURCE.test(release.git) });
  if (staged.manifest?.id !== release.id || staged.manifest?.version !== release.version) {
    await fs.rm(staged.dir, { recursive: true, force: true });
    throw fail(`Le paquet ne correspond pas au registre (${release.id}@${release.version}).`);
  }
  return { ...staged, registry: { commit: release.commit, verified: true } };
}
