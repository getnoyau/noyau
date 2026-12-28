// SPDX-License-Identifier: AGPL-3.0-only
// The helper a release ships already built, signed with Noyau's Developer ID and notarized: macOS then ties the permissions
// to the team and the bundle id, not to one build. It is a download attached to the release, never a file of the repository.
// Nothing pins its bytes: it is taken only when macOS says Apple notarized it for Noyau's team and this bundle id, and it was
// built from the helper source of this very version. Without it the helper is built on the Mac.
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { updateRepo } from "../../../update-check.js";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
export const SIGNED_BUNDLE_ID = "app.noyau.screen-helper";
// Noyau's Apple developer team: public, every signed Noyau application carries it.
export const SIGNER_TEAM = "GC74C5ZJ8Z";
export const ASSET = "noyau-screen-helper-macos.zip";
const MAX_BYTES = 30 * 1024 * 1024;
const DOWNLOAD_MS = 60_000;
// A release without it, or no network: not asked again at every look.
const ASK_AGAIN_MS = 6 * 3_600_000;

const refused = (why) => Object.assign(new Error(`The signed screen helper of this release was refused: ${why}. Nothing was installed or changed.`), { code: "signed-refused" });

const ownVersion = () => { try { return JSON.parse(fsSync.readFileSync(path.join(ROOT, "package.json"), "utf8")).version || ""; } catch { return ""; } };

/** The signed build of this version: cached(folder) -> path or null; fetch(folder) downloads it once. */
export function releaseSource({ version = ownVersion(), repo = updateRepo(process.env), fetchImpl = (...args) => fetch(...args), now = Date.now } = {}) {
  let missedAt = -Infinity;
  let running = null;
  const file = (folder) => path.join(folder, `signed-${version}.zip`);
  const cached = (folder) => (fsSync.existsSync(file(folder)) ? file(folder) : null);
  async function download(folder) {
    try {
      const response = await fetchImpl(`https://github.com/${repo}/releases/download/v${version}/${ASSET}`, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("not there");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new Error("too large");
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      await fs.writeFile(`${file(folder)}.part`, bytes, { mode: 0o600 });
      await fs.rename(`${file(folder)}.part`, file(folder));
      return file(folder);
    } catch {
      missedAt = now();
      return null;
    }
  }
  return {
    teamId: SIGNER_TEAM,
    cached,
    async fetch(folder) {
      if (cached(folder)) return file(folder);
      if (!version || now() - missedAt < ASK_AGAIN_MS) return null;
      running ||= download(folder).finally(() => { running = null; });
      return running;
    },
  };
}

// Apple's requirement of a Developer ID Application signature (both certificate marks), for one team and one bundle id,
// with a notarization ticket.
export const requirement = ({ teamId, bundleId }) => [
  "anchor apple generic",
  `identifier "${bundleId}"`,
  "certificate 1[field.1.2.840.113635.100.6.2.6] exists",
  "certificate leaf[field.1.2.840.113635.100.6.1.13] exists",
  `certificate leaf[subject.OU] = "${teamId}"`,
  "notarized",
].join(" and ");

export const checkSignature = (app, { teamId, bundleId = SIGNED_BUNDLE_ID }, run) => run("/usr/bin/codesign", ["--verify", "--deep", "--strict", "--check-notarization", `-R=${requirement({ teamId, bundleId })}`, app]);

// Unpacks the archive into an empty folder and returns the application in it, once everything about it has been checked.
export async function unpackSigned({ archive, teamId, into, appName, sourceHash, run }) {
  await run("/usr/bin/ditto", ["-x", "-k", archive, into]);
  const entries = await fs.readdir(into);
  if (entries.length !== 1 || entries[0] !== appName) throw refused(`the archive does not hold "${appName}" alone`);
  const app = path.join(into, appName);
  if (!(await fs.lstat(app)).isDirectory()) throw refused("the application in it is a link");
  await checkSignature(app, { teamId }, run).catch(() => { throw refused(`its signature is not a notarized Developer ID one of team ${teamId} for ${SIGNED_BUNDLE_ID}`); });
  // The signature covers Info.plist: a signed build of another version of the helper is refused.
  const info = await fs.readFile(path.join(app, "Contents/Info.plist"), "utf8").catch(() => "");
  if (/<key>NoyauSourceHash<\/key>\s*<string>([^<]*)<\/string>/.exec(info)?.[1] !== sourceHash) throw refused("it was built from another version of the helper");
  return app;
}

// Whether install would take this archive: everything install checks, in a folder of its own, once per archive. The card
// asks every few seconds.
const checked = new Map();
export async function hasSignedBuild({ archive, teamId, appName, sourceHash, run }) {
  let into = "";
  try {
    const { size, mtimeMs } = fsSync.statSync(archive);
    const key = [archive, size, mtimeMs, teamId, sourceHash].join("|");
    if (!checked.has(key)) {
      into = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signed-helper-"));
      checked.set(key, await unpackSigned({ archive, teamId, into, appName, sourceHash, run }).then(() => true, () => false));
    }
    return checked.get(key);
  } catch {
    return false;
  } finally {
    if (into) await fs.rm(into, { recursive: true, force: true });
  }
}
