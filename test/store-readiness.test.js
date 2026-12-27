// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { tr } from "../apps/web/src/i18n.js";
import { serverFromScan, nativeDemoActive, startNativeDemo, stopNativeDemo, takeNativeDemoTour } from "../apps/web/src/native-store.js";
import { bundledServerConfig, iosInfoPlistProfile } from "../scripts/mobile-store.mjs";

// What App Review and Google Play reject outright, checkable without Xcode or Play Console.
const read = (file) => fs.readFile(file, "utf8");
const memory = (initial = {}) => { const map = new Map(Object.entries(initial)); return { get length() { return map.size; }, key: (index) => [...map.keys()][index] ?? null, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), keys: () => [...map.keys()].sort() }; };

test("review notes fit App Store Connect's 4,000-character Notes field, QR steps included", async () => {
  const notes = (await read("docs/store/review-notes.md")).match(/```text\n([\s\S]*?)```/)[1];
  // Placeholders become an email, a password and a code: keep room for them.
  assert.ok(notes.length <= 3900, `${notes.length} characters`);
  assert.match(notes, /QR code/); assert.match(notes, /Tap "Scan"/); assert.match(notes, /Tap "Connect to Noyau"/); assert.match(notes, /review\.getnoyau\.com/); assert.match(notes, /Try the demo/);
});

test("QR code: HTTPS address shown by Noyau or noyau:// link, nothing else", () => {
  assert.equal(serverFromScan("https://192.168.1.42:4443/"), "https://192.168.1.42:4443");
  assert.equal(serverFromScan("  https://noyau.example.com/?view=setup#phone "), "https://noyau.example.com");
  assert.equal(serverFromScan("noyau://connect?server=https%3A%2F%2Fhome.example%3A4242"), "https://home.example:4242");
  assert.throws(() => serverFromScan("http://192.168.1.42:4300"), /HTTPS/);
  assert.throws(() => serverFromScan("bonjour"), /QR code/);
  assert.throws(() => serverFromScan("https://user:secret@home.example"), { message: tr("misc.httpsServerAddressRequiredWithout") });
  assert.throws(() => serverFromScan("noyau://connect"), /QR code/);
});

test("native demo: entering and leaving reload the app on the right data", () => {
  const storage = memory({ "noyau:language": "en" }); let reloads = 0;
  assert.equal(nativeDemoActive(storage), false);
  startNativeDemo(storage, () => reloads++);
  assert.equal(nativeDemoActive(storage), true);
  assert.equal(takeNativeDemoTour(storage), true, "visite au premier affichage");
  assert.equal(takeNativeDemoTour(storage), false, "not on every reload");
  for (const key of ["noyau:profile", "noyau:signed-in", "noyau-cache-:demo:todos"]) storage.setItem(key, "x");
  stopNativeDemo(storage, () => reloads++);
  assert.equal(nativeDemoActive(storage), false);
  assert.deepEqual(storage.keys(), ["noyau:language"], "the fake profile does not suggest a signed-in account");
  assert.equal(reloads, 2);
});

test("store build: the bundled UI is loaded, never the sample address", async () => {
  const tracked = JSON.parse(await read("capacitor.config.json"));
  const config = bundledServerConfig(tracked);
  assert.equal(config.server.url, undefined);
  assert.ok(!(config.server.allowNavigation || []).includes("localhost"));
  assert.equal(config.server.androidScheme, "https");
  assert.deepEqual(config.plugins, tracked.plugins);
});

test("Info.plist: permission texts, exempt encryption, background location removed in store builds", async () => {
  const plist = await read("apps/mobile/ios/App/App/Info.plist");
  for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryAddUsageDescription", "NSMicrophoneUsageDescription", "NSFaceIDUsageDescription", "NSLocalNetworkUsageDescription", "NSLocationWhenInUseUsageDescription"]) {
    assert.match(plist, new RegExp(`<key>${key}</key>\\s*<string>[^<]{30,}</string>`), key);
  }
  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  const store = iosInfoPlistProfile(plist, { store: true });
  assert.doesNotMatch(store, /UIBackgroundModes/);
  assert.equal(iosInfoPlistProfile(store, { store: false }), iosInfoPlistProfile(plist, { store: false }));
  assert.match(iosInfoPlistProfile(store, { store: false }), /<key>UIBackgroundModes<\/key>\s*<array>\s*<string>location<\/string>/);
  const swift = await read("apps/mobile/ios/App/App/NoyauBackgroundAlerts.swift");
  assert.match(swift, /guard Self\.backgroundLocationDeclared else \{ return \}/);
});

test("permission texts translated into French and English, included in the target", async () => {
  const plist = await read("apps/mobile/ios/App/App/Info.plist");
  const keys = [...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>/g)].map((match) => match[1]).sort();
  assert.ok(keys.includes("NSSpeechRecognitionUsageDescription"), "Web Speech dictation: iOS closes the app without this text");
  assert.doesNotMatch(plist, /never sent to the server/, "the weather sends the rounded position to the server");
  for (const lang of ["en", "fr", "es", "de"]) {
    const strings = await read(`apps/mobile/ios/App/App/${lang}.lproj/InfoPlist.strings`);
    assert.deepEqual([...strings.matchAll(/^"(\w+)" = "[^"]{30,}";$/gm)].map((match) => match[1]).sort(), keys, lang);
  }
  const project = await read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  assert.match(project, /\/\* InfoPlist\.strings in Resources \*\/,/);
  assert.match(project, /path = fr\.lproj\/InfoPlist\.strings;/);
  assert.match(project, /knownRegions = \(\s*en,\s*fr,/);
});

test("privacy manifest: no tracking, collection aligned with store answers, API reasons declared", async () => {
  const privacy = await read("apps/mobile/ios/App/App/PrivacyInfo.xcprivacy");
  assert.match(privacy, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  const collected = [...privacy.matchAll(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>NSPrivacyCollectedDataType(\w+)<\/string>/g)].map((match) => match[1]).sort();
  assert.deepEqual(collected, ["CoarseLocation", "DeviceID", "EmailAddress", "PurchaseHistory"]);
  assert.doesNotMatch(privacy, /NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/);
  const answers = await read("docs/store/privacy-answers.md");
  for (const label of ["Email Address", "Purchase History", "Device ID", "Coarse Location", "Firebase Cloud Messaging", "reconnaissance vocale"]) assert.match(answers, new RegExp(label, "i"), label);
  assert.match(privacy, /NSPrivacyAccessedAPICategoryUserDefaults[\s\S]*?CA92\.1/);
});

test("Android release (Play): no package install and no exact alarm", async () => {
  const release = await read("apps/mobile/android/app/src/release/AndroidManifest.xml");
  for (const permission of ["REQUEST_INSTALL_PACKAGES", "SCHEDULE_EXACT_ALARM"]) assert.match(release, new RegExp(`android\\.permission\\.${permission}" tools:node="remove"`), permission);
  assert.match(await read("apps/mobile/android/app/src/main/AndroidManifest.xml"), /android\.hardware\.camera" android:required="false"/);
});

test("opaque 1024 px App Store icon (rejected with an alpha channel)", async () => {
  const png = await fs.readFile("apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png");
  assert.equal(png.readUInt32BE(16), 1024); assert.equal(png.readUInt32BE(20), 1024);
  assert.equal(png[25], 2, "RGB PNG without alpha");
  const script = await read("scripts/build-mobile.mjs");
  assert.match(script, /resize\(1024, 1024\)\.flatten\(\{ background: "#0a0d0c" \}\)\.removeAlpha\(\)/);
});

test("native versions derived from package.json on every build", async () => {
  const script = await read("scripts/build-mobile.mjs");
  assert.match(script, /const versionCode = major \* 1000000 \+ minor \* 1000 \+ patch;/);
  assert.match(script, /MARKETING_VERSION = \$\{version\};/);
  assert.match(script, /CURRENT_PROJECT_VERSION = \$\{versionCode\};/);
  assert.match(script, /versionName "\$\{version\}"/);
  assert.match(script, /versionCode \$\{versionCode\}/);
});

test("store listing: lengths enforced by App Store Connect and Play Console", async () => {
  const listing = await read("docs/store/listing.md");
  const field = (label) => { const match = listing.match(new RegExp(`\\*\\*${label} ?:\\*\\* (.+)`)); assert.ok(match, label); return match[1].trim(); };
  for (const [labels, max] of [[["Nom", "Name", "Sous-titre", "Subtitle", "Nombre", "Subtítulo", "App-Name", "Untertitel"], 30], [["Mots-clés", "Keywords", "Palabras clave", "Schlüsselwörter"], 100], [["Texte promotionnel", "Promotional text", "Texto promocional", "Werbetext"], 170], [["Description courte \\(Play\\)", "Short description \\(Play\\)", "Descripción breve \\(Play\\)", "Kurzbeschreibung \\(Play\\)"], 80]]) {
    for (const label of labels) assert.ok(field(label).length <= max, `${label} > ${max}`);
  }
  // Personal or private project names: blocked by the scripts/publish-public.mjs check, without writing them here.
});
