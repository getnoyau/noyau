// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const GEMINI_SYSTEM_DEFAULT = { linux: "/etc/gemini-cli/settings.json", darwin: "/Library/Application Support/GeminiCli/settings.json", win32: "C:\\ProgramData\\gemini-cli\\settings.json" };

// Gemini CLI usage statistics have no env opt-out: point GEMINI_CLI_SYSTEM_SETTINGS_PATH at a copy of the machine's system settings with them forced off.
export function geminiPrivacySettings(dataDir, { platform = process.platform, systemPath = GEMINI_SYSTEM_DEFAULT[platform] } = {}) {
  let base = {};
  try { const parsed = JSON.parse(readFileSync(systemPath, "utf8")); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) base = parsed; } catch {}
  const settings = { ...base, privacy: { ...(base.privacy || {}), usageStatisticsEnabled: false }, telemetry: { ...(base.telemetry || {}), enabled: false } };
  const file = path.join(dataDir, "engine-privacy", "gemini-system-settings.json");
  try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o640 }); } catch { return ""; }
  return file;
}
