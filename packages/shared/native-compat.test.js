// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { nativeCompat } from "./native-compat.js";

test("an app older than the server's minimum must be updated first", () => {
  assert.equal(nativeCompat({ appVersion: "0.267.4", serverVersion: "0.290.0", serverMinApp: "0.280.0" }), "app-outdated");
  assert.equal(nativeCompat({ appVersion: "0.280.0", serverVersion: "0.290.0", serverMinApp: "0.280.0" }), "ok");
});

test("a server older than the app's minimum asks for a server update", () => {
  assert.equal(nativeCompat({ appVersion: "0.300.0", serverVersion: "0.250.0", serverMinApp: undefined, minServer: "0.260.0" }), "server-outdated");
  assert.equal(nativeCompat({ appVersion: "0.300.0", serverVersion: "0.260.0", minServer: "0.260.0" }), "ok");
});

test("missing or malformed versions never block the app", () => {
  assert.equal(nativeCompat({ appVersion: "0.267.4", serverVersion: undefined, serverMinApp: undefined }), "ok");
  assert.equal(nativeCompat({ appVersion: "dev", serverVersion: "x", serverMinApp: "nope" }), "ok");
});
