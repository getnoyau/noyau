// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UpdateChecker } from "../apps/server/update-check.js";

const BANNED_SDKS = ["posthog", "sentry", "amplitude", "mixpanel", "segment", "bugsnag", "rollbar", "datadog"];

test("no telemetry, analytics, or crash-reporting SDKs are installed", async () => {
  for (const pkgPath of ["package.json", "apps/connect/package.json"]) {
    // The relay stays out of the public repository.
    const raw = await fs.readFile(pkgPath, "utf8").catch((error) => { if (error.code === "ENOENT" && pkgPath.startsWith("apps/connect/")) return null; throw error; });
    if (!raw) continue;
    const pkg = JSON.parse(raw);
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    for (const dep of deps) {
      for (const banned of BANNED_SDKS) {
        assert.equal(dep.toLowerCase().includes(banned), false, `${pkgPath} should not depend on ${dep}`);
      }
    }
  }
});

test("UpdateChecker honors DO_NOT_TRACK=1 and NOYAU_OFFLINE=1 without outbound fetches", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-dnt-"));
  let called = 0;
  const fetchImpl = async () => { called += 1; throw new Error("unexpected network call"); };

  for (const env of [{ DO_NOT_TRACK: "1" }, { NOYAU_OFFLINE: "1" }]) {
    const checker = new UpdateChecker({ file: path.join(dir, "check.json"), currentVersion: "0.261.2", env, fetchImpl });
    await checker.check({ force: true });
    assert.equal(checker.settings().enabled, false);
    assert.equal(checker.settings().lockedByEnv, true);
  }
  assert.equal(called, 0);
  await fs.rm(dir, { recursive: true, force: true });
});
