// SPDX-License-Identifier: AGPL-3.0-only
// iOS and Android launch screens: #0a0d0c background, 56 pt/dp logo without tile, 32 above center.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { LAUNCH_MARK_SIZES, launchMarkSvg } from "../scripts/mobile-store.mjs";

const read = (file) => fs.readFile(file, "utf8");

test("the launch mark is the icon without its tile, cropped to the drawing", async () => {
  const mark = launchMarkSvg(await read("apps/web/public/icon.svg"));
  assert.doesNotMatch(mark, /<rect/);
  assert.match(mark, /viewBox="88 88 336 336"/);
  assert.match(mark, /#b8ff5e/);
});

test("iOS launch screen: dark background, 56 pt mark 32 pt above centre, images for every scale", async () => {
  const board = await read("apps/mobile/ios/App/App/Base.lproj/LaunchScreen.storyboard");
  assert.match(board, /red="0\.0392\d*" green="0\.0509\d*" blue="0\.0470\d*"/, "#0a0d0c");
  assert.match(board, /firstAttribute="width" constant="56"/);
  assert.match(board, /firstAttribute="centerY" secondItem="[^"]+" secondAttribute="centerY" constant="-32"/);
  assert.doesNotMatch(board, /systemBackgroundColor|scaleAspectFill/);
  const contents = JSON.parse(await read("apps/mobile/ios/App/App/Assets.xcassets/Splash.imageset/Contents.json"));
  assert.deepEqual(contents.images.map((image) => image.scale), LAUNCH_MARK_SIZES.map(([scale]) => scale));
  for (const image of contents.images) await fs.access(`apps/mobile/ios/App/App/Assets.xcassets/Splash.imageset/${image.filename}`);
});

test("Android launch screen and WebView share the dark background; no dead SplashScreen plugin config", async () => {
  const styles = await read("apps/mobile/android/app/src/main/res/values/styles.xml");
  assert.match(styles, /windowSplashScreenBackground">#0a0d0c/);
  assert.match(styles, /windowSplashScreenAnimatedIcon">@drawable\/splash_logo/);
  const logo = await read("apps/mobile/android/app/src/main/res/drawable/splash_logo.xml");
  assert.match(logo, /android:scaleX="0\.1666/);
  const config = JSON.parse(await read("capacitor.config.json"));
  assert.equal(config.backgroundColor, "#0a0d0c");
  assert.equal(config.plugins.SplashScreen, undefined, "@capacitor/splash-screen is not installed");
});
