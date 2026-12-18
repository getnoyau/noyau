// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DESKTOP, resolveDesktopReleases } from "./constants.mjs";
import { releaseListText } from "../../scripts/deploy-live.mjs";

test("a release list file given by the deploy is used instead of the network", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-releases-test-"));
  t.after(() => { delete process.env.NOYAU_RELEASES_FILE; fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, "desktop-releases.json");
  fs.writeFileSync(file, JSON.stringify([{ tag_name: "v0.900.1", assets: [{ name: "Noyau-0.900.1-linux-x86_64.AppImage" }] }]));
  process.env.NOYAU_RELEASES_FILE = file;
  const fetchImpl = () => { throw new Error("network must not be called"); };
  const found = await resolveDesktopReleases({ fetchImpl });
  assert.equal(found.linux, "0.900.1");
  assert.equal(DESKTOP.versions.linux, "0.900.1");
});

test("only a JSON array from gh api is sent to the build machine", () => {
  assert.equal(releaseListText({ ok: true, out: "[]" }), "[]");
  assert.equal(releaseListText({ ok: true, out: '{"message":"Bad credentials"}' }), "");
  assert.equal(releaseListText({ ok: false, out: "[]" }), "");
  assert.equal(releaseListText({ ok: true, out: "not json" }), "");
});
