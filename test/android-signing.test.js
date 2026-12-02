// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { missingAndroidSigning, parseProperties } from "../scripts/android-signing.mjs";

const SECRET = "ne-doit-pas-apparaitre";

test("parseProperties lit le format Java simple et ignore les commentaires", () => {
  assert.deepEqual(parseProperties("# clé\nstoreFile=../keys/upload.jks\nkeyAlias : upload\n\n! autre"), { storeFile: "../keys/upload.jks", keyAlias: "upload" });
});

test("signature AAB : manque nommé sans jamais citer de valeur", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "android"), { recursive: true });
  assert.equal((await missingAndroidSigning(root, {})).length, 4);
  const partial = await missingAndroidSigning(root, { NOYAU_ANDROID_KEYSTORE_PASSWORD: SECRET, NOYAU_ANDROID_KEY_PASSWORD: SECRET });
  assert.deepEqual(partial, ["NOYAU_ANDROID_KEYSTORE ou storeFile", "NOYAU_ANDROID_KEY_ALIAS ou keyAlias"]);
  assert.doesNotMatch(partial.join(" "), new RegExp(SECRET));
});

test("signature AAB : fichier de propriétés complet, chemin relatif à android/", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "android"), { recursive: true });
  await fs.writeFile(path.join(root, "android/keystore.properties"), `storeFile=upload.jks\nstorePassword=${SECRET}\nkeyAlias=upload\nkeyPassword=${SECRET}\n`);
  assert.deepEqual(await missingAndroidSigning(root, {}), ["fichier de clé introuvable"]);
  await fs.writeFile(path.join(root, "android/upload.jks"), "x");
  assert.deepEqual(await missingAndroidSigning(root, {}), []);
});

test("build.gradle signe la release seulement avec une clé hors dépôt", async () => {
  const gradle = await fs.readFile(new URL("../android/app/build.gradle", import.meta.url), "utf8");
  assert.match(gradle, /if \(releaseSigned\) signingConfig signingConfigs\.release/);
  for (const name of ["NOYAU_ANDROID_KEYSTORE", "NOYAU_ANDROID_KEYSTORE_PASSWORD", "NOYAU_ANDROID_KEY_ALIAS", "NOYAU_ANDROID_KEY_PASSWORD"]) assert.ok(gradle.includes(`"${name}"`), name);
  assert.doesNotMatch(gradle, /storePassword\s+["']/);
  const ignore = await fs.readFile(new URL("../.gitignore", import.meta.url), "utf8");
  assert.match(ignore, /^android\/keystore\.properties$/m);
  assert.match(ignore, /^\*\.jks$/m);
});
