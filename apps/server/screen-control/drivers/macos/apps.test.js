// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findApps } from "./apps.js";

// Bundles with a JSON Info.plist, read by a stand-in for plutil so that the test runs on any system.
async function bundle(root, folder, info, script = false) {
  const contents = path.join(root, folder, "Contents");
  await fs.mkdir(path.join(contents, "MacOS"), { recursive: true });
  await fs.writeFile(path.join(contents, "Info.plist"), JSON.stringify(info));
  await fs.writeFile(path.join(contents, "MacOS", info.CFBundleExecutable), script ? "#!/bin/sh\n" : "binary");
}
const value = async (file, key) => JSON.parse(await fs.readFile(file, "utf8"))[key] || "";

test("an application is found by file name, bundle name, id or shown name; scripts are marked", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "apps-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await bundle(root, "Calculator.app", { CFBundleIdentifier: "com.apple.calculator", CFBundleExecutable: "Calculator" });
  await bundle(root, "Utilities/Terminal.app", { CFBundleIdentifier: "com.apple.Terminal", CFBundleName: "Terminal", CFBundleExecutable: "Terminal" });
  await bundle(root, "Tidy.app", { CFBundleIdentifier: "x.tidy", CFBundleExecutable: "applet" });
  await bundle(root, "Wrapper.app", { CFBundleIdentifier: "x.wrapper", CFBundleExecutable: "run" }, true);
  const options = { roots: [root], value, shown: async (file) => (file.endsWith("Calculator.app") ? "Calculette" : ""), languages: async () => ["fr"], translated: async (file, languages) => (file.endsWith("Calculator.app") && languages.includes("fr") ? ["Calculatrice"] : []) };
  const found = async (name) => (await findApps(name, options)).map((app) => [app.bundleId, app.isScript]);
  assert.deepEqual(await found("calculator"), [["com.apple.calculator", false]]);
  assert.deepEqual(await found("Calculette"), [["com.apple.calculator", false]]);
  assert.deepEqual(await found("Calculatrice"), [["com.apple.calculator", false]]);
  assert.deepEqual(await found("com.apple.terminal"), [["com.apple.Terminal", false]]);
  assert.deepEqual(await found("Tidy"), [["x.tidy", true]]);
  assert.deepEqual(await found("Wrapper"), [["x.wrapper", true]]);
  assert.deepEqual(await found("../Calculator"), []);
  assert.deepEqual(await found(""), []);
});
