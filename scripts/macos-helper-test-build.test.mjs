// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testSource } from "./macos-helper-test-build.mjs";
import { EXCLUDES } from "./publish-public.mjs";

const source = fs.readFileSync(new URL("../apps/server/screen-control/drivers/macos/helper.swift", import.meta.url), "utf8");

test("the test build changes the service name and the folder, never the real service, and is kept out of releases", () => {
  const patched = testSource(source, "app.noyau.test-server");
  assert.match(patched, /let serviceLabel = "app\.noyau\.test-server"/);
  assert.match(patched, /screen-helper-test"/);
  assert.match(patched, /return pid == servicePid\(\)/);
  for (const label of ["dev.noyau.server", "", 'x" ; "']) assert.throws(() => testSource(source, label), /test service/);
  assert.ok(EXCLUDES.some((entry) => entry.path === "scripts/macos-helper-test-build.mjs"));
});
