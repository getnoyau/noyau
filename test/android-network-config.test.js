// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { androidNetworkXml, configureAndroidNetworkResources } from "../scripts/android-network-config.mjs";
test("Android custom CA trust is limited to exact HTTPS host, leaving hostname validation enabled", () => {
 const xml = androidNetworkXml("https://192.168.1.8:4242"); assert.match(xml, /<domain includeSubdomains="false">192\.168\.1\.8<\/domain>/); assert.match(xml, /@raw\/noyau_local_ca/); assert.match(xml, /cleartextTrafficPermitted="false"/); assert.doesNotMatch(xml, /trust-all|hostnameVerifier/i); assert.doesNotMatch(xml, /src="user"/);
 assert.throws(() => androidNetworkXml("http://example.com"), { message: "Invalid native HTTPS URL." }); assert.throws(() => androidNetworkXml("https://evil.example/path"), { message: "Invalid native HTTPS URL." }); assert.throws(() => androidNetworkXml("https://user:pass@example.com"), { message: "Invalid native HTTPS URL." });
});
test("missing private configuration removes generated anchors and falls back to default trust", async (t) => {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"noyau-android-trust-")); t.after(() => fs.rm(root,{recursive:true,force:true}));
 for (const variant of ["debug","release"]) { const dir=path.join(root,"apps/mobile/android/app/src",variant,"res/xml"); await fs.mkdir(dir,{recursive:true}); await fs.writeFile(path.join(dir,"network_security_config.xml"),"stale"); }
 assert.equal(await configureAndroidNetworkResources(root, null, null), false);
 for (const variant of ["debug","release"]) await assert.rejects(fs.stat(path.join(root,"apps/mobile/android/app/src",variant,"res/xml/network_security_config.xml")), { code: "ENOENT" });
});
test("shipped Android app trusts no user CA and shares files from its cache only", async () => {
 const network = await fs.readFile(new URL("../apps/mobile/android/app/src/main/res/xml/network_security_config.xml", import.meta.url), "utf8");
 assert.match(network, /<certificates src="system" \/>/); assert.doesNotMatch(network, /src="user"/); assert.doesNotMatch(network, /cleartextTrafficPermitted="true"/);
 const paths = await fs.readFile(new URL("../apps/mobile/android/app/src/main/res/xml/file_paths.xml", import.meta.url), "utf8");
 assert.deepEqual([...paths.matchAll(/<([a-z-]+-path)\b/g)].map((match) => match[1]), ["cache-path"]);
});
// Capacitor's WebChromeClient asks for both at once when a page wants the microphone: one missing refuses both.
test("Android declares both permissions the WebView asks for with the microphone", async () => {
 const manifest = await fs.readFile(new URL("../apps/mobile/android/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
 for (const name of ["RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS"]) assert.match(manifest, new RegExp(`<uses-permission android:name="android\\.permission\\.${name}"\\s*/>`));
});
