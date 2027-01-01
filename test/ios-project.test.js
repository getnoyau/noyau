// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// No Xcode on Linux: these checks catch what would break the first build on the Mac.
const app = "apps/mobile/ios/App/App";
const read = (file) => fs.readFile(file, "utf8");
const ANDROID_ONLY = new Set(["NoyauAndroidInstaller"]);

async function sources(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!["node_modules", "dist", "public"].includes(entry.name)) out.push(...await sources(full)); }
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("every Swift file of the app target is compiled", async () => {
  const project = await read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  const phase = project.match(/isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/)[1];
  const swift = (await fs.readdir(app)).filter((file) => file.endsWith(".swift"));
  assert.ok(swift.length >= 4);
  for (const file of swift) assert.match(phase, new RegExp(`/\\* ${file.replace(".", "\\.")} in Sources \\*/`), file);
});

test("each native plugin called from JavaScript exists on iOS and is registered by the bridge", async () => {
  const swift = (await Promise.all((await fs.readdir(app)).filter((file) => file.endsWith(".swift")).map((file) => read(path.join(app, file))))).join("\n");
  const plugins = [...swift.matchAll(/class (\w+): CAPPlugin, CAPBridgedPlugin[\s\S]*?jsName = "(\w+)"/g)].map(([, cls, jsName]) => ({ cls, jsName }));
  assert.deepEqual(plugins.map((plugin) => plugin.jsName).sort(), ["BiometricVault", "NoyauBackgroundAlerts", "NoyauBilling", "NoyauLiveUi", "NoyauLiveWidget", "NoyauPairing", "NoyauSecureStore", "NoyauShare", "NoyauSocket", "WireGuardLauncher"]);
  const bridge = await read(`${app}/NoyauBridgeViewController.swift`);
  for (const { cls } of plugins) assert.match(bridge, new RegExp(`registerPluginInstance\\(${cls}\\(\\)\\)`), cls);
  const used = new Set();
  for (const file of await sources("apps/web/src")) for (const [, name] of (await read(file)).matchAll(/registerPlugin\(\s*["'](\w+)["']/g)) used.add(name);
  const missing = [...used].filter((name) => !ANDROID_ONLY.has(name) && !plugins.some((plugin) => plugin.jsName === name));
  assert.deepEqual(missing, []);
});

test("Face ID, push and Capacitor plugins are declared without any team or secret", async () => {
  const plist = await read(`${app}/Info.plist`);
  assert.match(plist, /<key>NSFaceIDUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
  assert.match(await read(`${app}/App.entitlements`), /aps-environment<\/key><string>\$\(APS_ENVIRONMENT\)/);
  const project = await read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  assert.match(project, /APS_ENVIRONMENT = development;/); assert.match(project, /APS_ENVIRONMENT = production;/);
  assert.doesNotMatch(project, /DEVELOPMENT_TEAM = \w+;/);
  const exportOptions = await read("apps/mobile/ios/ExportOptions.example.plist");
  assert.doesNotMatch(exportOptions, /teamID|provisioningProfiles/);
  const { dependencies } = JSON.parse(await read("package.json"));
  const pkg = await read("apps/mobile/ios/App/CapApp-SPM/Package.swift");
  for (const name of Object.keys(dependencies).filter((dep) => dep.startsWith("@capacitor/") && !["@capacitor/core", "@capacitor/cli", "@capacitor/android", "@capacitor/ios"].includes(dep))) {
    assert.ok(pkg.includes(`node_modules/${name}"`), name);
  }
});

test("the share extension is built, embedded and shares the App Group with the app", async () => {
  const project = await read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  assert.match(project, /productType = "com\.apple\.product-type\.app-extension";/);
  assert.match(project, /NoyauShare\.appex in Embed Foundation Extensions/);
  assert.match(project, /dstSubfolderSpec = 13;/);
  assert.match(project, /ShareViewController\.swift in Sources/);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = com\.getnoyau\.app\.share;/);
  const group = "<string>group.com.getnoyau.app</string>";
  assert.ok((await read(`${app}/App.entitlements`)).includes(group));
  assert.ok((await read("apps/mobile/ios/App/NoyauShare/NoyauShare.entitlements")).includes(group));
  assert.match(await read(`${app}/Info.plist`), /<string>noyau<\/string>/);
  assert.match(await read("apps/mobile/ios/App/NoyauShare/Info.plist"), /com\.apple\.share-services/);
});

test("the home-screen widget compiles every Swift file of its folder and reads the App Group", async () => {
  const project = await read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
  const phase = project.match(/E0160000000000000000000A \/\* Sources \*\/ = \{[\s\S]*?files = \(([\s\S]*?)\);/)[1];
  const folder = "apps/mobile/ios/App/NoyauWidgetExtension";
  const swift = (await fs.readdir(folder)).filter((file) => file.endsWith(".swift"));
  assert.ok(swift.length >= 4);
  for (const file of [...swift, "NoyauAgentsAttributes.swift"]) assert.match(phase, new RegExp(`/\\* ${file.replace(".", "\\.")} in Sources \\*/`), file);
  for (const file of swift) assert.match(project, new RegExp(`path = ${file.replace(".", "\\.")};`), file);
  const code = (await Promise.all(swift.map((file) => read(path.join(folder, file))))).join("\n");
  assert.match(code, /group\.com\.getnoyau\.app/);
  assert.match(code, /\.systemLarge/);
  // Interactive tabs only exist from iOS 17; the deployment target stays at 15.
  assert.match(code, /@available\(iOS 17\.0, \*\)\nstruct NoyauWidgetTabIntent: AppIntent/);
  assert.ok((await read(`${folder}/NoyauWidgetExtension.entitlements`)).includes("<string>group.com.getnoyau.app</string>"));
  const plugin = await read(`${app}/NoyauLiveWidgetPlugin.swift`);
  for (const method of ["syncState", "clearState", "stopLiveActivity"]) assert.match(plugin, new RegExp(`name: "${method}"`));
  // The real logo ships as a vector template in the extension's own asset catalog.
  const resources = project.match(/E0160000000000000000000C \/\* Resources \*\/ = \{[\s\S]*?files = \(([\s\S]*?)\);/)[1];
  assert.match(resources, /Assets\.xcassets in Resources/);
  const logo = JSON.parse(await read(`${folder}/Assets.xcassets/NoyauLogo.imageset/Contents.json`));
  assert.equal(logo.properties["template-rendering-intent"], "template");
  assert.equal(logo.properties["preserves-vector-representation"], true);
  assert.ok((await fs.readFile(`${folder}/Assets.xcassets/NoyauLogo.imageset/${logo.images[0].filename}`)).subarray(0, 5).toString() === "%PDF-");
  assert.match(code, /Image\("NoyauLogo"\)/);
  // Live Activity: up to three active agents with their timers, and the app's own language.
  const attributes = await read(`${app}/NoyauAgentsAttributes.swift`);
  for (const field of ["agents: [LiveAgent]?", "labels: [String: String]?", "lang: String?"]) assert.ok(attributes.includes(`public var ${field}`), field);
  assert.match(code, /style: \.timer/);
  assert.match(await read(`${folder}/Info.plist`), /CFBundleLocalizations[\s\S]*<string>de<\/string>/);
});

test("frames are cut off from native code before the first page, and the app says so to the web UI", async () => {
  const bridge = await read(`${app}/NoyauBridgeViewController.swift`);
  assert.match(bridge, /capacitorDidLoad\(\) \{[\s\S]*?frameGuard\.install\(on: webView\)\s*self\.frameGuard = frameGuard/);
  // The two origins Capacitor can open: its own (bundled UI, snapshots, offline fallback) and the server's. Another one would lose its plugins.
  assert.match(bridge, /let config = bridge\?\.config,[\s\S]*?appURLs: \[config\.serverURL, config\.localURL\]\)/);
  assert.deepEqual([...bridge.matchAll(/URL\(string: "(\w+:\/\/[^/"]+)\/index\.html"\)/g)].map(([, origin]) => origin), ["capacitor://localhost"]);
  const { server } = JSON.parse(await read("capacitor.config.json"));
  assert.deepEqual([server.iosScheme, server.hostname], [undefined, undefined], "the offline fallback opens capacitor://localhost");
  assert.match(bridge, /var framesIsolated: Bool \{ frameGuard != nil \}/);
  assert.match(bridge, /if NoyauFrameGuard\.leavesPreview\(navigationAction\) \{ decisionHandler\(\.cancel\); return \}/);
  assert.match(await read(`${app}/NoyauLiveUiPlugin.swift`), /"framesIsolated": \(self\.controller as\? NoyauBridgeViewController\)\?\.framesIsolated \?\? false/);
  // The guard replaces Capacitor's handler by name: a renamed handler would leave the original in place.
  assert.match(await read("node_modules/@capacitor/ios/Capacitor/Capacitor/WebViewDelegationHandler.swift"), /private let handlerName = "bridge"/);
  assert.match(await read(`${app}/NoyauFrameGuard.swift`), /static let handlerName = "bridge"/);
});

test("the pinned socket says it carries the app's other sockets and sends audio as bytes", async () => {
  const bridge = await read(`${app}/NoyauBridgeViewController.swift`);
  const plugin = bridge.slice(bridge.indexOf("class NoyauSocketPlugin"), bridge.indexOf("class WireGuardLauncherPlugin"));
  assert.match(plugin, /CAPPluginMethod\(name: "capabilities"/);
  assert.match(plugin, /@objc func capabilities[^\n]*"home": NoyauPinnedHttpHandler\.bundledOrigin\(\)/);
  for (const path of ["/ws/terminal/", "/ws/voice", "/ws/session-changes"]) assert.ok(plugin.includes(`"${path}"`), path);
  assert.match(plugin, /message = \.data\(bytes\)/);
});
