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
