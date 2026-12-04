#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { configureAndroidNetworkResources } from "./android-network-config.mjs";
import { missingAndroidSigning } from "./android-signing.mjs";
import { LAUNCH_MARK_SIZES, bundledServerConfig, iosInfoPlistProfile, launchMarkSvg, nativeProfile } from "./mobile-store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const platform = process.argv[2] || "android";
const prepareOnly = process.argv.includes("--prepare-only");
const share = process.argv.includes("--share");
const bundle = process.argv.includes("--aab");
// --store: store app, without built-in server (connection by QR or address, demo). The AAB always goes to the Play Store.
const store = bundle || process.argv.includes("--store");
if (!["android", "ios"].includes(platform)) throw new Error("Usage: node scripts/build-mobile.mjs android|ios [--prepare-only] [--store] [--aab] [--share]");
const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const [major, minor, patch] = version.split(".").map(Number); const versionCode = major * 1000000 + minor * 1000 + patch;
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
// App Store numeric id (App Store Connect > App Information > Apple ID): rating and update buttons open the listing with it.
const iosAppId = String(process.env.NOYAU_IOS_APP_ID || "6841210081").trim();
if (iosAppId && !/^\d{6,12}$/.test(iosAppId)) throw new Error("NOYAU_IOS_APP_ID must be a numeric App Store ID (App Store Connect > App Information > Apple ID).");
if (store && platform === "ios" && !iosAppId) console.warn("NOYAU_IOS_APP_ID missing: 'Update' and 'Rate Noyau' will not be able to open the App Store listing.");
// Own output directory: dist/ is what the live server serves, with precompressed copies (.gz/.br, duplicate Android
// assets) and older chunks kept for open tabs that must not ship inside the app.
run(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", path.join(root, ".data/mobile-web"), "--emptyOutDir"], { env: store ? { VITE_NOYAU_HOME: "1", ...process.env, VITE_NOYAU_BUNDLED: "1", VITE_NOYAU_STORE: "1", VITE_NOYAU_IOS_APP_ID: iosAppId } : { ...process.env, VITE_NOYAU_BUNDLED: "1" } });
const icon = await fs.readFile(path.join(root, "apps/web/public/icon.svg"));
if (platform === "android") {
  const gradle = path.join(root, "apps/mobile/android/app/build.gradle");
  await fs.writeFile(gradle, (await fs.readFile(gradle, "utf8")).replace(/versionCode \d+/, `versionCode ${versionCode}`).replace(/versionName "[^"]+"/, `versionName "${version}"`));
  for (const [density, size, foreground] of [["mdpi", 48, 108], ["hdpi", 72, 162], ["xhdpi", 96, 216], ["xxhdpi", 144, 324], ["xxxhdpi", 192, 432]]) {
    for (const name of ["ic_launcher.png", "ic_launcher_round.png"]) await sharp(icon).resize(size, size).png().toFile(path.join(root, `apps/mobile/android/app/src/main/res/mipmap-${density}/${name}`));
    await sharp(icon).resize(foreground, foreground).png().toFile(path.join(root, `apps/mobile/android/app/src/main/res/mipmap-${density}/ic_launcher_foreground.png`));
  }
} else {
  const project = path.join(root, "apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  await fs.writeFile(project, (await fs.readFile(project, "utf8")).replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`).replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${versionCode};`));
  // App Store: square icon without alpha channel (ITMS-90717); iOS rounds the corners itself.
  const squareIcon = Buffer.from(icon.toString("utf8").replace(/ rx="\d+"/, ""));
  await sharp(squareIcon).resize(1024, 1024).flatten({ background: "#0a0d0c" }).removeAlpha().png().toFile(path.join(root, "apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"));
  const mark = Buffer.from(launchMarkSvg(icon.toString("utf8")));
  for (const [scale, size] of LAUNCH_MARK_SIZES) await sharp(mark, { density: 72 * size / 336 * 4 }).resize(size, size).png().toFile(path.join(root, `apps/mobile/ios/App/App/Assets.xcassets/Splash.imageset/launch-mark@${scale}.png`));
}
run("npx", ["cap", "sync", platform]);
// Instance-specific non-secret connection hints and the public CA are bundled only
// into native assets, never Git or the web server's dist directory.
const connectionPath = path.join(root, ".data/native-connection.json");
const connection = store ? null : await fs.readFile(connectionPath, "utf8").then(JSON.parse).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
let nativeCertificate = null;
const assets = path.join(root, platform === "ios" ? "apps/mobile/ios/App/App/public" : "apps/mobile/android/app/src/main/assets/public");
if (connection) {
  const target = new URL(connection.homeUrl);
  if (target.protocol !== "https:" || target.username || target.password || target.pathname !== "/" || target.search || target.hash) throw new Error("Invalid native HTTPS URL in .data/native-connection.json.");
  let hasCertificate = false; let caFingerprint = null;
  if (connection.publicCaFile) {
    const certFile = await fs.realpath(path.resolve(root, connection.publicCaFile));
    const allowed = (await fs.realpath(path.join(root, ".data/tls"))) + path.sep;
    if (!certFile.startsWith(allowed) || !certFile.endsWith(".cer")) throw new Error("Expected a public certificate at .data/tls/*.cer.");
    const certificate = await fs.readFile(certFile); if (certificate.length < 100 || certificate.length > 20000 || certificate.includes(Buffer.from("PRIVATE KEY"))) throw new Error("Invalid public certificate.");
    const x509 = new crypto.X509Certificate(certificate); if (!x509.ca) throw new Error("The supplied certificate is not a CA certificate."); caFingerprint = x509.fingerprint256; nativeCertificate = certificate;
    await fs.writeFile(path.join(assets, "native-home-ca.cer"), certificate); hasCertificate = true;
  }
  await fs.writeFile(path.join(assets, "native-home.json"), JSON.stringify({ homeUrl: target.origin, hasCertificate, caFingerprint }) + "\n");
  // The tracked capacitor.config.json only holds a localhost placeholder: the synced native copy gets this instance's address.
  const synced = path.join(root, platform === "ios" ? "apps/mobile/ios/App/App/capacitor.config.json" : "apps/mobile/android/app/src/main/assets/capacitor.config.json");
  const nativeConfig = JSON.parse(await fs.readFile(synced, "utf8"));
  nativeConfig.server = { ...nativeConfig.server, url: target.origin, allowNavigation: [...new Set([target.hostname, ...(nativeConfig.server?.allowNavigation || [])])] };
  await fs.writeFile(synced, JSON.stringify(nativeConfig, null, 2) + "\n");
} else {
  await fs.rm(path.join(assets, "native-home.json"), { force: true });
  await fs.rm(path.join(assets, "native-home-ca.cer"), { force: true });
  const synced = path.join(root, platform === "ios" ? "apps/mobile/ios/App/App/capacitor.config.json" : "apps/mobile/android/app/src/main/assets/capacitor.config.json");
  await fs.writeFile(synced, JSON.stringify(bundledServerConfig(JSON.parse(await fs.readFile(synced, "utf8"))), null, 2) + "\n");
}
await fs.writeFile(path.join(assets, "native-profile.json"), JSON.stringify(nativeProfile({ store, noyauHome: process.env.VITE_NOYAU_HOME === "1", iosAppId })) + "\n");
if (platform === "ios") {
  const plist = path.join(root, "apps/mobile/ios/App/App/Info.plist");
  await fs.writeFile(plist, iosInfoPlistProfile(await fs.readFile(plist, "utf8"), { store }));
}
if (platform === "android") await configureAndroidNetworkResources(root, connection?.homeUrl, nativeCertificate);
if (prepareOnly) { console.log(`${platform}${store ? " (store)" : ""}: sources and resources synced (${version}), no binary claimed.`); process.exit(0); }
const output = path.join(root, ".data/mobile-builds"); await fs.mkdir(output, { recursive: true, mode: 0o700 });
let artifact; let kind;
if (platform === "android") {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(os.homedir(), "Android/Sdk");
  const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
  if (bundle) {
    const missing = await missingAndroidSigning(root, process.env);
    if (missing.length) throw new Error(`AAB not generated: Play Store signing configuration is incomplete (${missing.join(", ")}). See docs/android-build.md. Do not add any keys to the repository.`);
    run(path.join(root, "apps/mobile/android/gradlew"), ["-p", "apps/mobile/android", "bundleRelease"], { env });
    artifact = path.join(output, `noyau-${version}-android.aab`); kind = "release";
    await fs.copyFile(path.join(root, "apps/mobile/android/app/build/outputs/bundle/release/app-release.aab"), artifact);
  } else {
    run(path.join(root, "apps/mobile/android/gradlew"), ["-p", "apps/mobile/android", "assembleDebug"], { env });
    artifact = path.join(output, `noyau-${version}-android-debug.apk`); kind = "debug";
    await fs.copyFile(path.join(root, "apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk"), artifact);
  }
} else {
  if (process.platform !== "darwin") throw new Error("IPA not generated: a Mac with Xcode, an Apple team, and a signing profile are required. On Linux, use --prepare-only.");
  if (!/^[A-Z0-9]{10}$/.test(process.env.APPLE_TEAM_ID || "")) throw new Error("APPLE_TEAM_ID is required (10-character Apple team ID). Do not add certificates to the repository.");
  // Without a provided file: install on the team's registered iPhones (automatic signing).
  const exportOptions = process.env.NOYAU_IOS_EXPORT_OPTIONS || path.join(root, "apps/mobile/ios/ExportOptions.example.plist");
  const archive = path.join(output, "Noyau.xcarchive"); const exported = path.join(output, "ios-export");
  run("xcodebuild", ["-project", "apps/mobile/ios/App/App.xcodeproj", "-scheme", "App", "-configuration", "Release", "-destination", "generic/platform=iOS", "-archivePath", archive, `DEVELOPMENT_TEAM=${process.env.APPLE_TEAM_ID}`, "-allowProvisioningUpdates", "archive"]);
  run("xcodebuild", ["-exportArchive", "-archivePath", archive, "-exportPath", exported, "-exportOptionsPlist", exportOptions, "-allowProvisioningUpdates"]);
  const name = (await fs.readdir(exported)).find((file) => file.endsWith(".ipa")); if (!name) throw new Error("Xcode did not produce a signed IPA.");
  artifact = path.join(output, `noyau-${version}-ios.ipa`); kind = "signed"; await fs.copyFile(path.join(exported, name), artifact);
}
if (share) {
  const result = execFileSync(process.execPath, ["scripts/noyau-file.mjs", "put", artifact, path.basename(artifact)], { cwd: root, encoding: "utf8" });
  const uploaded = JSON.parse(result); if (!uploaded.success) throw new Error("Binary upload to Shared Files was not confirmed.");
  const manifestFile = path.join(root, ".data/mobile-releases.json"); const current = await fs.readFile(manifestFile, "utf8").then(JSON.parse).catch(() => ({}));
  await fs.writeFile(manifestFile, JSON.stringify({ ...current, [platform === "android" ? (bundle ? "androidBundle" : "android") : "ios"]: { version, kind, filename: uploaded.filename, url: uploaded.url, builtAt: new Date().toISOString() } }, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ shared: true, filename: uploaded.filename, version, kind }));
} else console.log(`${platform} ${version} : binary produced (${kind}). Use --share to drop it into Shared Files.`);
