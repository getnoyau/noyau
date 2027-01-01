// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (file) => fs.readFileSync(new URL(`../apps/mobile/ios/App/App/${file}`, import.meta.url), "utf8");

// An app built with the iOS 27 SDK and no scene life cycle stops at launch.
test("the iOS app declares a scene delegate that exists and forwards links", () => {
  assert.match(read("Info.plist"), /<key>UIApplicationSceneManifest<\/key>[\s\S]*<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/);
  const source = read("AppDelegate.swift");
  assert.match(source, /class SceneDelegate: UIResponder, UIWindowSceneDelegate/);
  for (const entry of ["openURLContexts", "continue userActivity", "connectionOptions.urlContexts", "connectionOptions.userActivities"]) assert.ok(source.includes(entry), entry);
});
