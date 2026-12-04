// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { geminiPrivacySettings } from "./engine-privacy.js";

test("Gemini system settings keep the machine's settings and force usage statistics and telemetry off", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-privacy-"));
  try {
    const systemPath = path.join(dir, "system.json");
    fs.writeFileSync(systemPath, JSON.stringify({ privacy: { usageStatisticsEnabled: true, other: 1 }, general: { vimMode: true } }));
    const file = geminiPrivacySettings(dir, { systemPath });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { privacy: { usageStatisticsEnabled: false, other: 1 }, general: { vimMode: true }, telemetry: { enabled: false } });
    const bare = geminiPrivacySettings(dir, { systemPath: path.join(dir, "missing.json") });
    assert.deepEqual(JSON.parse(fs.readFileSync(bare, "utf8")), { privacy: { usageStatisticsEnabled: false }, telemetry: { enabled: false } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
