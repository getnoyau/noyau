// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { missingAndroidSigning, parseProperties } from "../scripts/android-signing.mjs";

const SECRET = "ne-doit-pas-apparaitre";

test("parseProperties reads the simple Java format and ignores comments", () => {
  assert.deepEqual(parseProperties("# clé\nstoreFile=../keys/upload.jks\nkeyAlias : upload\n\n! autre"), { storeFile: "../keys/upload.jks", keyAlias: "upload" });
});

test("AAB signing: missing entries named without ever quoting a value", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "apps/mobile/android"), { recursive: true });
  assert.equal((await missingAndroidSigning(root, {})).length, 4);
  const partial = await missingAndroidSigning(root, { NOYAU_ANDROID_KEYSTORE_PASSWORD: SECRET, NOYAU_ANDROID_KEY_PASSWORD: SECRET });
  assert.deepEqual(partial, ["NOYAU_ANDROID_KEYSTORE or storeFile", "NOYAU_ANDROID_KEY_ALIAS or keyAlias"]);
  assert.doesNotMatch(partial.join(" "), new RegExp(SECRET));
});

test("AAB signing: complete properties file, path relative to apps/mobile/android/", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "apps/mobile/android"), { recursive: true });
  await fs.writeFile(path.join(root, "apps/mobile/android/keystore.properties"), `storeFile=upload.jks\nstorePassword=${SECRET}\nkeyAlias=upload\nkeyPassword=${SECRET}\n`);
  assert.deepEqual(await missingAndroidSigning(root, {}), ["keystore file not found"]);
  await fs.writeFile(path.join(root, "apps/mobile/android/upload.jks"), "x");
  assert.deepEqual(await missingAndroidSigning(root, {}), []);
});

test("build.gradle signs the release only with a key outside the repo", async () => {
  const gradle = await fs.readFile(new URL("../apps/mobile/android/app/build.gradle", import.meta.url), "utf8");
  assert.match(gradle, /if \(releaseSigned\) signingConfig signingConfigs\.release/);
  for (const name of ["NOYAU_ANDROID_KEYSTORE", "NOYAU_ANDROID_KEYSTORE_PASSWORD", "NOYAU_ANDROID_KEY_ALIAS", "NOYAU_ANDROID_KEY_PASSWORD"]) assert.ok(gradle.includes(`"${name}"`), name);
  assert.doesNotMatch(gradle, /storePassword\s+["']/);
  const ignore = await fs.readFile(new URL("../.gitignore", import.meta.url), "utf8");
  assert.match(ignore, /^apps\/mobile\/android\/keystore\.properties$/m);
  assert.match(ignore, /^\*\.jks$/m);
});
