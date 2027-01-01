// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { androidNetworkXml } from "../scripts/android-network-config.mjs";
test("Android custom CA trust is limited to exact HTTPS host, leaving hostname validation enabled", () => {
 const xml = androidNetworkXml("https://192.168.1.8:4242"); assert.match(xml, /<domain includeSubdomains="false">192\.168\.1\.8<\/domain>/); assert.match(xml, /@raw\/noyau_local_ca/); assert.match(xml, /cleartextTrafficPermitted="false"/); assert.doesNotMatch(xml, /trust-all|hostnameVerifier/i); assert.doesNotMatch(xml, /src="user"/);
 assert.throws(() => androidNetworkXml("http://example.com"), { message: "Invalid native HTTPS URL." }); assert.throws(() => androidNetworkXml("https://evil.example/path"), { message: "Invalid native HTTPS URL." }); assert.throws(() => androidNetworkXml("https://user:pass@example.com"), { message: "Invalid native HTTPS URL." });
});
test("shipped Android app trusts no user CA and shares files from its cache only", async () => {
 const network = await fs.readFile(new URL("../apps/mobile/android/app/src/main/res/xml/network_security_config.xml", import.meta.url), "utf8");
 assert.match(network, /<certificates src="system" \/>/); assert.doesNotMatch(network, /src="user"/); assert.doesNotMatch(network, /cleartextTrafficPermitted="true"/);
 const paths = await fs.readFile(new URL("../apps/mobile/android/app/src/main/res/xml/file_paths.xml", import.meta.url), "utf8");
 assert.deepEqual([...paths.matchAll(/<([a-z-]+-path)\b/g)].map((match) => match[1]), ["cache-path"]);
});
