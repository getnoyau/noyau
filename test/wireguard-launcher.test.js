// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('Android launcher targets only WireGuard and declares package visibility only in debug', async () => {
 const java = await readFile('apps/mobile/android/app/src/main/java/com/getnoyau/app/WireGuardLauncherPlugin.java', 'utf8');
 const manifest = await readFile('apps/mobile/android/app/src/main/AndroidManifest.xml', 'utf8');
 const debug = await readFile('apps/mobile/android/app/src/debug/AndroidManifest.xml', 'utf8');
 const main = await readFile('apps/mobile/android/app/src/main/java/com/getnoyau/app/MainActivity.java', 'utf8');
 assert.match(java, /getLaunchIntentForPackage\("com\.wireguard\.android"\)/); assert.match(java, /intent == null/);
 assert.doesNotMatch(manifest, /com\.wireguard\.android|android\.permission\.BIND_VPN_SERVICE/); assert.match(debug, /<package android:name="com\.wireguard\.android"/); assert.match(main, /registerPlugin\(WireGuardLauncherPlugin\.class\)/);
});
test('iOS bridge opens the WireGuard App Store page (no URL scheme exists)', async () => {
 const swift = await readFile('apps/mobile/ios/App/App/NoyauBridgeViewController.swift', 'utf8');
 assert.match(swift, /registerPluginInstance\(WireGuardLauncherPlugin\(\)\)/);
 assert.match(swift, /itms-apps:\/\/apps\.apple\.com\/app\/id1441195209/); assert.doesNotMatch(swift, /shortcuts:\/\//);
 assert.match(swift, /UIApplication\.shared\.open\(url/);
});
