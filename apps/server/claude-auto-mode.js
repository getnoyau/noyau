// SPDX-License-Identifier: AGPL-3.0-only
// Does the installed Claude Code have the native auto mode (a classifier reviews each action)? Asked once per binary.
import { execFile } from "node:child_process";

const HELP_TIMEOUT_MS = 5_000;

/** True when `claude --help` lists "auto" among the --permission-mode choices. */
export function helpListsAutoMode(help) {
  const option = String(help || "").match(/--permission-mode\b[\s\S]*?(?=\n\s*-{1,2}[a-z]|$)/i);
  return Boolean(option) && /\bauto\b/.test(option[0]);
}

function readHelp(binary) {
  return new Promise((resolve) => {
    const child = execFile(binary, ["--help"], { timeout: HELP_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => resolve(error ? "" : stdout));
    child.stdin?.end();
  });
}

/** Detector that asks the CLI once; a CLI that cannot be read counts as having no auto mode and is asked again later. */
export function createAutoModeDetector({ binary = "claude", help = readHelp } = {}) {
  let answer = null;
  const detect = async () => {
    const text = await Promise.resolve(help(binary)).catch(() => "");
    if (!text) answer = null;
    return helpListsAutoMode(text);
  };
  return () => (answer ||= detect());
}
