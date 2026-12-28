// SPDX-License-Identifier: AGPL-3.0-only
// Signs the macOS screen helper for a release with the Apple developer account Xcode is signed in to: Xcode signs with the
// Developer ID certificate Apple manages for the team and has the app notarized. No certificate, key or password is read,
// the account is never printed, nothing is installed and nothing is uploaded: the zip it writes is attached to the release by hand.
//   node scripts/sign-macos-screen-helper.mjs [--team <id>] [--out <folder>] [--dry-run]
//   node scripts/sign-macos-screen-helper.mjs --check <zip>
// --check: would an install of this checkout take this zip? Reads it only.
// --dry-run: builds and reads the team; signs nothing with Apple and sends nothing.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { infoPlist, sourceHash } from "../apps/server/screen-control/drivers/macos/app.js";
import { ASSET, checkSignature, SIGNED_BUNDLE_ID, SIGNER_TEAM, unpackSigned } from "../apps/server/screen-control/drivers/macos/signed.js";
import { isMainScript } from "./main-script.mjs";

const execFileAsync = promisify(execFile);
const SOURCE = path.join(import.meta.dirname, "../apps/server/screen-control/drivers/macos/helper.swift");
const APP = "Noyau Screen Helper.app";
const ICON = path.join(path.dirname(SOURCE), "Noyau.icns");
const FRAMEWORKS = ["AppKit", "ApplicationServices", "ScreenCaptureKit", "Carbon", "UserNotifications"].flatMap((name) => ["-framework", name]);
const LONG_MS = 30 * 60_000;
const NOTARY_TRIES = 80;
const NOTARY_WAIT_MS = 15_000;

export class Missing extends Error {}

// What xcodebuild prints can name the account and the certificate's holder.
export const redact = (text) => String(text).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<account>").replace(/(Developer ID Application|Apple [A-Za-z]+): [^"\n(]+/g, "$1: <name> ");

// -> the paid team of the accounts Xcode is signed in to.
export async function xcodeTeam(run, wanted = "") {
  const { stdout } = await run("/usr/bin/defaults", ["read", "com.apple.dt.Xcode", "IDEProvisioningTeamByIdentifier"]).catch(() => ({ stdout: "" }));
  const teams = [...new Set([...stdout.matchAll(/\{[^{}]*\}/g)].map(([block]) => (/isFreeProvisioningTeam = 1;/.test(block) ? "" : /teamID = "?([A-Z0-9]{10})"?;/.exec(block)?.[1])).filter(Boolean))];
  if (wanted) { if (teams.includes(wanted)) return wanted; throw new Missing(`Xcode has no paid team ${wanted}.`); }
  if (!teams.length) throw new Missing("Xcode is signed in to no paid Apple developer team. Add the account in Xcode: Settings > Accounts.");
  if (teams.length > 1) throw new Missing(`Xcode has ${teams.length} paid teams (${teams.join(", ")}): name one with --team.`);
  return teams[0];
}

const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${body}\n</dict></plist>\n`;
const entries = (values) => Object.entries(values).map(([key, value]) => `<key>${key}</key><string>${value}</string>`).join("");
const VERSIONS = { CFBundleShortVersionString: "1.0", CFBundleVersion: "1" };

// An archive made by hand, as Xcode would leave it for an app it built itself.
export async function writeArchive(archive, teamId) {
  await fs.writeFile(path.join(archive, "Info.plist"), plist(`<key>ArchiveVersion</key><integer>2</integer><key>CreationDate</key><date>${new Date().toISOString().slice(0, 19)}Z</date>${entries({ Name: "NoyauScreenHelper", SchemeName: "NoyauScreenHelper" })}<key>ApplicationProperties</key><dict>${entries({ ApplicationPath: `Applications/${APP}`, CFBundleIdentifier: SIGNED_BUNDLE_ID, ...VERSIONS, SigningIdentity: "-", Team: teamId })}</dict>`));
}

async function xcodebuild(run, args) {
  return run("/usr/bin/xcodebuild", args, { timeout: LONG_MS, maxBuffer: 1 << 26 }).catch((error) => {
    const lines = `${error.stdout || ""}\n${error.stderr || ""}\n${error.message}`.split("\n").filter((line) => /error/i.test(line));
    throw new Error(`xcodebuild failed: ${redact(lines.slice(0, 4).join(" | ")).slice(0, 600)}`);
  });
}

// What the signed app must still be after Xcode signed it again: hardened runtime, no entitlement, both processors.
export async function checkKept(app, teamId, run) {
  const { stderr: details } = await run("/usr/bin/codesign", ["-dvv", app]);
  if (!/flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(details)) throw new Error("The signed helper lost the hardened runtime.");
  if (/^TeamIdentifier=(.*)$/m.exec(details)?.[1] !== teamId) throw new Error(`The signed helper does not name the team ${teamId}.`);
  if (/^Identifier=(.*)$/m.exec(details)?.[1] !== SIGNED_BUNDLE_ID) throw new Error(`The signed helper is not ${SIGNED_BUNDLE_ID}.`);
  const { stdout: entitlements } = await run("/usr/bin/codesign", ["-d", "--entitlements", "-", "--xml", app]);
  if (/<key>/.test(entitlements)) throw new Error("The signed helper gained entitlements it was not built with.");
  const { stdout: archs } = await run("/usr/bin/lipo", ["-archs", path.join(app, "Contents/MacOS/NoyauScreenHelper")]);
  if (!/arm64/.test(archs) || !/x86_64/.test(archs)) throw new Error("The signed helper is not universal.");
}

// The slices are built apart: Xcode looks at every program it finds in an archive.
export async function buildUniversal(folder, run) {
  const app = path.join(folder, APP);
  await fs.mkdir(path.join(app, "Contents/MacOS"), { recursive: true });
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-slices-"));
  try {
    const slices = [];
    for (const arch of ["arm64", "x86_64"]) {
      slices.push(path.join(work, `helper-${arch}`));
      await run("/usr/bin/xcrun", ["swiftc", "-O", "-swift-version", "5", "-target", `${arch}-apple-macos14.0`, "-o", slices.at(-1), SOURCE, ...FRAMEWORKS], { timeout: LONG_MS });
    }
    await run("/usr/bin/lipo", ["-create", "-output", path.join(app, "Contents/MacOS/NoyauScreenHelper"), ...slices]);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
  await fs.writeFile(path.join(app, "Contents/Info.plist"), infoPlist(SIGNED_BUNDLE_ID, sourceHash()));
  await fs.mkdir(path.join(app, "Contents/Resources"), { recursive: true });
  await fs.copyFile(ICON, path.join(app, "Contents/Resources/Noyau.icns"));
  return app;
}

// What an install checks, on a zip already made: signed before, or downloaded from the release.
export async function check({ zip, run = execFileAsync, log = console.log }) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-check-helper-"));
  try {
    await unpackSigned({ archive: zip, teamId: SIGNER_TEAM, into: folder, appName: APP, sourceHash: sourceHash(), run });
    // An install does not mind, the release does: the icon is not part of the source hash.
    await fs.access(path.join(folder, APP, "Contents/Resources/Noyau.icns")).catch(() => { throw new Error("This zip holds no Noyau icon: sign again."); });
    log(`An install of this checkout takes ${zip} (source ${sourceHash()}).`);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

export async function sign({ team = "", out, isDryRun = false, run = execFileAsync, build = buildUniversal, log = console.log, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  // Only Noyau's team: an install refuses any other.
  const teamId = await xcodeTeam(run, team || SIGNER_TEAM);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-helper-"));
  try {
    const archive = path.join(folder, "Noyau.xcarchive");
    const app = await build(path.join(archive, "Products/Applications"), run);
    await run("/usr/bin/codesign", ["--force", "--sign", "-", "--options", "runtime", "--identifier", SIGNED_BUNDLE_ID, app]);
    if (isDryRun) {
      log(`Dry run: the universal app builds, team ${teamId}. Nothing was signed with Apple or sent.`);
      return { teamId };
    }
    await writeArchive(archive, teamId);
    const options = path.join(folder, "upload.plist");
    await fs.writeFile(options, plist(`${entries({ method: "developer-id", signingStyle: "automatic", teamID: teamId, destination: "upload" })}`));
    await xcodebuild(run, ["-exportArchive", "-archivePath", archive, "-exportOptionsPlist", options, "-exportPath", path.join(folder, "upload"), "-allowProvisioningUpdates"]);
    const notarized = path.join(folder, "notarized");
    for (let attempt = 1; ; attempt += 1) {
      try { await xcodebuild(run, ["-exportNotarizedApp", "-archivePath", archive, "-exportPath", notarized]); break; } catch (error) {
        if (attempt >= NOTARY_TRIES) throw new Error(`Apple has not notarized the helper yet. ${error.message}`);
        await wait(NOTARY_WAIT_MS);
      }
    }
    const signed = path.join(notarized, APP);
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", signed]);
    await run("/usr/bin/xcrun", ["stapler", "validate", signed]);
    await run("/usr/sbin/spctl", ["-a", "-t", "exec", signed]);
    await checkKept(signed, teamId, run);
    // The very check an install makes.
    await checkSignature(signed, { teamId }, run);
    await fs.mkdir(out, { recursive: true });
    const zip = path.join(out, ASSET);
    await run("/usr/bin/ditto", ["-c", "-k", "--keepParent", signed, zip]);
    const bytes = await fs.readFile(zip);
    // And the zip itself, unpacked as an install would, in a folder that goes with the rest.
    const unpacked = path.join(folder, "unpacked");
    await fs.mkdir(unpacked);
    await unpackSigned({ archive: zip, teamId, into: unpacked, appName: APP, sourceHash: sourceHash(), run });
    log(`Signed and notarized: ${zip} (${bytes.length} bytes)\nbundle id: ${SIGNED_BUNDLE_ID}\nsource: ${sourceHash()}\nAttach it to the release of this version: gh release upload v<version> ${zip}`);
    return { zip, teamId, size: bytes.length };
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

if (isMainScript(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => { const at = args.indexOf(name); return at < 0 ? "" : args.splice(at, 2)[1] || ""; };
  const out = path.resolve(option("--out") || "dist-screen-helper");
  const team = option("--team");
  const zip = option("--check");
  await (zip ? check({ zip: path.resolve(zip) }) : sign({ team, out, isDryRun: args.includes("--dry-run") })).catch((error) => { console.error(redact(error.message)); process.exitCode = 1; });
}
