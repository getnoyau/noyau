// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { inSandbox } from "./agent-context.js";
import { spawn } from "node:child_process";

const statusline = process.argv[2];
const dataDir = process.env.NOYAU_DATA_DIR || new URL("../.data", import.meta.url).pathname;
let raw = "";
for await (const chunk of process.stdin) raw += chunk;

const forward = new Promise((resolve) => {
  if (!statusline) return resolve();
  const child = spawn("/bin/bash", [statusline], { stdio: ["pipe", "pipe", "inherit"] });
  child.stdout.pipe(process.stdout);
  child.stdin.end(raw);
  child.on("close", resolve);
  child.on("error", resolve);
});

const report = (async () => {
  try {
    // In the sandbox .data is hidden: the agent's own token reports its context window (Noyau ignores its quota).
    const token = inSandbox(dataDir) ? process.env.NOYAU_AGENT_TOKEN : (await fs.readFile(`${dataDir}/access-token`, "utf8")).trim();
    if (!token) return;
    await fetch(`${(process.env.NOYAU_API_URL || "http://127.0.0.1:4242").replace(/^https:/, "http:")}/api/hooks/claude-statusline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(process.env.NOYAU_SESSION_ID ? { "x-noyau-session-id": process.env.NOYAU_SESSION_ID } : {}) },
      body: raw || "{}",
      signal: AbortSignal.timeout(1000),
    });
  } catch { /* dashboard quota remains last known value */ }
})();

await Promise.all([forward, report]);
