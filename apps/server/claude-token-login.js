// SPDX-License-Identifier: AGPL-3.0-only
// Reconnects an account with `claude setup-token`, then falls back to the ordinary sign-in when that fails:
// claude-token-login.js [--ordinary] <claude> <ordinary sign-in arguments…>, CLAUDE_CONFIG_DIR naming the account.
// --ordinary goes straight to the ordinary sign-in.
// The command prints its token on screen: it runs in a private terminal and only the link and the prompt are repeated here.
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import pty from "node-pty";
import xterm from "@xterm/headless";
import { saveToken, tokenFile } from "./claude-long-token.js";
import { probeClaudeToken } from "./claude-quota.js";

// Wide enough for the link and the token to stay on one line.
const SIZE = { cols: 1500, rows: 60 };
const LINK_TIMEOUT_MS = 60_000;
const MAX_REFUSED_CODES = 3;
const dir = process.env.CLAUDE_CONFIG_DIR;
const ordinaryOnly = process.argv[2] === "--ordinary";
const [bin, ...ordinaryLogin] = process.argv.slice(ordinaryOnly ? 3 : 2);
const report = (result) => console.info("[claude.setup-token]", path.basename(dir), result);

async function requestToken() {
  const screen = new xterm.Terminal({ ...SIZE, allowProposedApi: true });
  const child = pty.spawn(bin, ["setup-token"], SIZE);
  const forward = (data) => child.write(data.toString());
  process.stdin.setRawMode?.(true);
  process.stdin.on("data", forward);
  let link = null, token = null, refused = 0, refusalShown = false;
  const noLink = setTimeout(() => { if (!link) child.kill(); }, LINK_TIMEOUT_MS);

  const scan = () => {
    const buffer = screen.buffer.active;
    let refusal = false, url = null;
    for (let row = 0; row < buffer.length; row += 1) {
      const line = buffer.getLine(row).translateToString(true).trim();
      url = line.match(/^https:\/\/\S+\/oauth\/authorize\?\S+/)?.[0] || url;
      token = line.match(/\bsk-ant-oat\d\d-[\w-]{32,}/)?.[0] || token;
      if (/Press Enter to retry/i.test(line)) refusal = true;
    }
    if (refusal && !refusalShown) {
      refused += 1;
      if (refused >= MAX_REFUSED_CODES) child.kill();
      else {
        console.log("\nThis code was not accepted. Open the link again and paste the new code.");
        // Claude Code shows the same link again after a few seconds.
        link = null;
        child.write("\r");
      }
    }
    refusalShown = refusal;
    if (url && url !== link && !refusal && !token) {
      link = url;
      console.log(`${url}\nPaste code here:`);
    }
  };
  child.onData((data) => screen.write(data, scan));
  const code = await new Promise((resolve) => child.onExit(({ exitCode }) => screen.write("", () => { scan(); resolve(exitCode); })));
  clearTimeout(noLink);
  process.stdin.off("data", forward);
  process.stdin.pause();
  process.stdin.setRawMode?.(false);
  screen.dispose();
  if (code || !token) throw new Error("No token was issued");
  return token;
}

function ordinarySignIn() {
  const child = spawn(bin, ordinaryLogin, { stdio: "inherit" });
  child.on("error", () => process.exit(127));
  child.on("exit", async (code) => {
    // The new ordinary sign-in replaces an older long-lived one.
    if (code === 0) await fs.rm(tokenFile(dir), { force: true });
    process.exit(code ?? 1);
  });
}

async function longLivedSignIn() {
  const token = await requestToken();
  // A token Anthropic refuses is worth nothing; without an answer (network), it is kept and the next quota reading tells.
  const probe = await probeClaudeToken(token).catch(() => null);
  if (probe?.status === 401) throw new Error("Token refused");
  await saveToken(dir, token, { organizationId: probe?.organizationId || null });
  report("saved");
}

if (ordinaryOnly) ordinarySignIn();
else await longLivedSignIn().catch(() => {
  report("failed; using auth login");
  console.log("\x1b[2J\x1b[H");
  ordinarySignIn();
});
