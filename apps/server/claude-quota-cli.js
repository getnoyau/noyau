// SPDX-License-Identifier: AGPL-3.0-only
// The 5 h and 7 d figures, read by Claude Code itself: of a long-lived token, whose direct API request is answered with
// HTTP 429 and no quota header, and of a sign-in that only Claude Code can read (Mac Keychain). One smallest possible turn, whose stream carries a rate_limit_event.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { parseClaudeRateLimits } from "./usage.js";

const TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 1_000_000;
// No tool, no MCP server, no setting of the user or of a project (so no hook or plugin), no saved conversation.
const ARGS = ["-p", "ok", "--model", "claude-haiku-5-5", "--max-turns", "1", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
  "--no-session-persistence", "--system-prompt", "Reply ok.", "--output-format", "stream-json", "--verbose"];

// Nothing of the server's own Claude sign-in may answer for the account, and nothing may be billed to an API key.
// Without a token Claude Code uses its own sign-in, which it files under the folder it is given: none for the default one.
function cleanEnv(env, dir, token, isDefaultFolder) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(CLAUDE|ANTHROPIC)/i.test(name)));
  return { ...kept, ...(isDefaultFolder ? {} : { CLAUDE_CONFIG_DIR: dir }), ...(token ? { CLAUDE_CODE_OAUTH_TOKEN: token } : {}), CLAUDE_CODE_MAX_RETRIES: "1", DISABLE_AUTOUPDATER: "1" };
}

function parseStream(text) {
  let windows = null, refused = false;
  for (const line of text.split("\n")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === "rate_limit_event") windows = event.rate_limit_info?.unifiedWindows || windows;
    else if (event?.error === "authentication_failed" || (event?.type === "result" && event.is_error && event.api_error_status === 401)) refused = true;
  }
  return { windows, refused };
}

const figure = (window) => (Number.isFinite(window?.utilization) ? { utilization: window.utilization * 100, resets_at: window.resetsAt } : null);

/**
 * { status: "ok", quota } | { status: "refused" } | { status: "failed", reason }. A reason is one of fixed words,
 * never what the program printed: that could repeat the token.
 */
export async function readClaudeQuota(dir, token, { command = ["claude"], timeoutMs = TIMEOUT_MS, env = process.env, isDefaultFolder = false } = {}) {
  // Always the same empty folder: Claude Code keeps an entry per folder it was started in.
  const cwd = path.join(dir, ".noyau-quota-read");
  await fs.mkdir(cwd, { recursive: true, mode: 0o700 });
  const [bin, ...first] = command;
  const { output, ended } = await new Promise((resolve) => {
    let output = "", timer = null;
    const child = spawn(bin, [...first, ...ARGS], { cwd, env: cleanEnv(env, dir, token, isDefaultFolder), stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const done = (ended) => { clearTimeout(timer); child.stdout.destroy(); resolve({ output, ended }); };
    timer = setTimeout(() => { child.kill("SIGKILL"); done("timeout"); }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { if (output.length < MAX_OUTPUT) output += chunk; });
    child.on("error", () => done("no-cli"));
    child.on("close", () => done("exit"));
  });
  const { windows, refused } = parseStream(output);
  const quota = windows && parseClaudeRateLimits({ five_hour: figure(windows.five_hour), seven_day: figure(windows.seven_day) }, { utilizationPercent: true });
  if (quota?.fiveHour || quota?.sevenDay) return { status: "ok", quota };
  if (refused) return { status: "refused" };
  return { status: "failed", reason: ended === "exit" ? "no-figures" : ended };
}
