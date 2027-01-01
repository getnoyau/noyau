// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { missingAndroidSigning } from "../scripts/android-signing.mjs";

const SECRET = "ne-doit-pas-apparaitre";

test("AAB signing: missing entries named without ever quoting a value", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-signing-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "apps/mobile/android"), { recursive: true });
  assert.equal((await missingAndroidSigning(root, {})).length, 4);
  const partial = await missingAndroidSigning(root, { NOYAU_ANDROID_KEYSTORE_PASSWORD: SECRET, NOYAU_ANDROID_KEY_PASSWORD: SECRET });
  assert.deepEqual(partial, ["NOYAU_ANDROID_KEYSTORE or storeFile", "NOYAU_ANDROID_KEY_ALIAS or keyAlias"]);
  assert.doesNotMatch(partial.join(" "), new RegExp(SECRET));
});
