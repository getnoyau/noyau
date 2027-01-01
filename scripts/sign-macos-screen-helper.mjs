// SPDX-License-Identifier: AGPL-3.0-only
// Signs the macOS screen helper for a release with the Apple developer account Xcode is signed in to: Xcode signs with the
// Developer ID certificate Apple manages for the team and has the app notarized. No certificate, key or password is read,
// the account is never printed, nothing is installed and nothing is uploaded: the zip it writes is attached to the release by hand.
//   node scripts/sign-macos-screen-helper.mjs [--team <id>] [--out <folder>] [--dry-run]
//   node scripts/sign-macos-screen-helper.mjs --check <zip>
// --app noyau: the same for the application "Noyau" (apps/server/macos-app), a second zip.
// --check: would an install of this checkout take this zip? Reads it only.
// --dry-run: builds and reads the team; signs nothing with Apple and sends nothing.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { infoPlist, sourceHash } from "../apps/server/screen-control/drivers/macos/app.js";
import { ASSET, checkSignature, SIGNED_BUNDLE_ID, SIGNER_TEAM, unpackSigned } from "../apps/server/screen-control/drivers/macos/signed.js";
import * as noyau from "../apps/server/macos-app/bundle.js";
import { isMainScript } from "./main-script.mjs";

const execFileAsync = promisify(execFile);
const SOURCE = path.join(import.meta.dirname, "../apps/server/screen-control/drivers/macos/helper.swift");
const APP = "Noyau Screen Helper.app";
const ICON = path.join(path.dirname(SOURCE), "Noyau.icns");
const FRAMEWORKS = ["AppKit", "ApplicationServices", "ScreenCaptureKit", "Carbon", "UserNotifications"].flatMap((name) => ["-framework", name]);
const LONG_MS = 30 * 60_000;
const NOTARY_TRIES = 80;
const NOTARY_WAIT_MS = 15_000;

const LAUNCHER = path.join(import.meta.dirname, "../apps/server/macos-app/launcher.swift");

export const HELPER = { app: APP, bundleId: SIGNED_BUNDLE_ID, executable: "NoyauScreenHelper", asset: ASSET, label: "helper", entitlements: [], source: SOURCE, frameworks: FRAMEWORKS, plist: () => infoPlist(SIGNED_BUNDLE_ID, sourceHash()) };
export const NOYAU = { app: noyau.APP, bundleId: noyau.BUNDLE_ID, executable: noyau.EXECUTABLE, asset: noyau.ASSET, label: "application", entitlements: noyau.ENTITLEMENTS, source: LAUNCHER, frameworks: [], plist: noyau.infoPlist };

export class Missing extends Error {}

// What xcodebuild prints can name the account and the certificate's holder.
export const redact = (text) => String(text).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<account>").replace(/(Developer ID Application|Apple [A-Za-z]+): [^"\n(]+/g, "$1: <name> ");

// -> the paid team of the accounts Xcode is signed in to.
export async function xcodeTeam(run, wanted = "") {
  const { stdout } = await run("/usr/bin/defaults", ["read", "com.apple.dt.Xcode", "IDEProvisioningTeamByIdentifier"]).catch(() => ({ stdout: "" }));
  // Xcode 27 records the accounts but no longer their teams there: a named team is then left for Apple to accept or refuse.
  if (wanted && !stdout.trim()) {
    const accounts = await run("/usr/bin/defaults", ["read", "com.apple.dt.Xcode", "DVTDeveloperAccountManagerAppleIDLists"]).catch(() => ({ stdout: "" }));
    if (/identifier\s*=/.test(accounts.stdout)) return wanted;
  }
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
export async function writeArchive(archive, teamId, product = HELPER) {
  await fs.writeFile(path.join(archive, "Info.plist"), plist(`<key>ArchiveVersion</key><integer>2</integer><key>CreationDate</key><date>${new Date().toISOString().slice(0, 19)}Z</date>${entries({ Name: product.executable, SchemeName: product.executable })}<key>ApplicationProperties</key><dict>${entries({ ApplicationPath: `Applications/${product.app}`, CFBundleIdentifier: product.bundleId, ...VERSIONS, SigningIdentity: "-", Team: teamId })}</dict>`));
}

async function xcodebuild(run, args) {
  return run("/usr/bin/xcodebuild", args, { timeout: LONG_MS, maxBuffer: 1 << 26 }).catch((error) => {
    const lines = `${error.stdout || ""}\n${error.stderr || ""}\n${error.message}`.split("\n").filter((line) => /error/i.test(line));
    throw new Error(`xcodebuild failed: ${redact(lines.slice(0, 4).join(" | ")).slice(0, 600)}`);
  });
}

// What the signed app must still be after Xcode signed it again: hardened runtime, its own entitlements only, both processors.
export async function checkKept(app, teamId, run, product = HELPER) {
  const { stderr: details } = await run("/usr/bin/codesign", ["-dvv", app]);
  if (!/flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(details)) throw new Error("The signed helper lost the hardened runtime.");
  if (/^TeamIdentifier=(.*)$/m.exec(details)?.[1] !== teamId) throw new Error(`The signed helper does not name the team ${teamId}.`);
  if (/^Identifier=(.*)$/m.exec(details)?.[1] !== product.bundleId) throw new Error(`The signed ${product.label} is not ${product.bundleId}.`);
  const { stdout: entitlements } = await run("/usr/bin/codesign", ["-d", "--entitlements", "-", "--xml", app]);
  const kept = [...entitlements.matchAll(/<key>([^<]*)<\/key>/g)].map(([, key]) => key);
  if (kept.join() !== product.entitlements.join()) throw new Error(`The signed ${product.label} has other entitlements than it was built with.`);
  const { stdout: archs } = await run("/usr/bin/lipo", ["-archs", path.join(app, "Contents/MacOS", product.executable)]);
  if (!/arm64/.test(archs) || !/x86_64/.test(archs)) throw new Error(`The signed ${product.label} is not universal.`);
}

// The slices are built apart: Xcode looks at every program it finds in an archive.
export async function buildUniversal(folder, run, product = HELPER) {
  const app = path.join(folder, product.app);
  await fs.mkdir(path.join(app, "Contents/MacOS"), { recursive: true });
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-slices-"));
  try {
    const slices = [];
    for (const arch of ["arm64", "x86_64"]) {
      slices.push(path.join(work, `helper-${arch}`));
      await run("/usr/bin/xcrun", ["swiftc", "-O", "-swift-version", "5", "-target", `${arch}-apple-macos14.0`, "-o", slices.at(-1), product.source, ...product.frameworks], { timeout: LONG_MS });
    }
    await run("/usr/bin/lipo", ["-create", "-output", path.join(app, "Contents/MacOS", product.executable), ...slices]);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
  await fs.writeFile(path.join(app, "Contents/Info.plist"), product.plist());
  await fs.mkdir(path.join(app, "Contents/Resources"), { recursive: true });
  await fs.copyFile(ICON, path.join(app, "Contents/Resources/Noyau.icns"));
  return app;
}

// What an install checks, on a zip already made: signed before, or downloaded from the release.
// The application holds no version of the helper: its signature is what makes it.
async function unpack({ archive, teamId, into, run, product }) {
  if (product === HELPER) return unpackSigned({ archive, teamId, into, appName: product.app, sourceHash: sourceHash(), run });
  await run("/usr/bin/ditto", ["-x", "-k", archive, into]);
  const app = path.join(into, product.app);
  await checkSignature(app, { teamId, bundleId: product.bundleId }, run);
  return app;
}

export async function check({ zip, run = execFileAsync, log = console.log, product = HELPER }) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-check-helper-"));
  try {
    await unpack({ archive: zip, teamId: SIGNER_TEAM, into: folder, run, product });
    // An install does not mind, the release does: the icon is not part of the source hash.
    await fs.access(path.join(folder, product.app, "Contents/Resources/Noyau.icns")).catch(() => { throw new Error("This zip holds no Noyau icon: sign again."); });
    log(`An install of this checkout takes ${zip}${product === HELPER ? ` (source ${sourceHash()})` : ""}.`);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

export async function sign({ team = "", out, isDryRun = false, run = execFileAsync, build = buildUniversal, log = console.log, product = HELPER, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  // Only Noyau's team: an install refuses any other.
  const teamId = await xcodeTeam(run, team || SIGNER_TEAM);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-helper-"));
  try {
    const archive = path.join(folder, "Noyau.xcarchive");
    const app = await build(path.join(archive, "Products/Applications"), run, product);
    const entitled = path.join(folder, "entitlements.plist");
    if (product.entitlements.length) await fs.writeFile(entitled, plist(product.entitlements.map((key) => `<key>${key}</key><true/>`).join("")));
    await run("/usr/bin/codesign", ["--force", "--sign", "-", "--options", "runtime", ...(product.entitlements.length ? ["--entitlements", entitled] : []), "--identifier", product.bundleId, app]);
    if (isDryRun) {
      log(`Dry run: the universal app builds, team ${teamId}. Nothing was signed with Apple or sent.`);
      return { teamId };
    }
    await writeArchive(archive, teamId, product);
    const options = path.join(folder, "upload.plist");
    await fs.writeFile(options, plist(`${entries({ method: "developer-id", signingStyle: "automatic", teamID: teamId, destination: "upload" })}`));
    await xcodebuild(run, ["-exportArchive", "-archivePath", archive, "-exportOptionsPlist", options, "-exportPath", path.join(folder, "upload"), "-allowProvisioningUpdates"]);
    const notarized = path.join(folder, "notarized");
    for (let attempt = 1; ; attempt += 1) {
      try { await xcodebuild(run, ["-exportNotarizedApp", "-archivePath", archive, "-exportPath", notarized]); break; } catch (error) {
        if (attempt >= NOTARY_TRIES) throw new Error(`Apple has not notarized the ${product.label} yet. ${error.message}`);
        await wait(NOTARY_WAIT_MS);
      }
    }
    const signed = path.join(notarized, product.app);
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", signed]);
    await run("/usr/bin/xcrun", ["stapler", "validate", signed]);
    await run("/usr/sbin/spctl", ["-a", "-t", "exec", signed]);
    await checkKept(signed, teamId, run, product);
    // The very check an install makes.
    await checkSignature(signed, { teamId, bundleId: product.bundleId }, run);
    await fs.mkdir(out, { recursive: true });
    const zip = path.join(out, product.asset);
    await run("/usr/bin/ditto", ["-c", "-k", "--keepParent", signed, zip]);
    const bytes = await fs.readFile(zip);
    // And the zip itself, unpacked as an install would, in a folder that goes with the rest.
    const unpacked = path.join(folder, "unpacked");
    await fs.mkdir(unpacked);
    await unpack({ archive: zip, teamId, into: unpacked, run, product });
    log(`Signed and notarized: ${zip} (${bytes.length} bytes)\nbundle id: ${product.bundleId}\n${product === HELPER ? `source: ${sourceHash()}\n` : ""}Attach it to the release of this version: gh release upload v<version> ${zip}`);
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
  const product = option("--app") === "noyau" ? NOYAU : HELPER;
  await (zip ? check({ zip: path.resolve(zip), product }) : sign({ team, out, product, isDryRun: args.includes("--dry-run") })).catch((error) => { console.error(redact(error.message)); process.exitCode = 1; });
}
