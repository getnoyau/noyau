// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

// What App Review and Google Play reject outright, checkable without Xcode or Play Console.
const read = (file) => fs.readFile(file, "utf8");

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
