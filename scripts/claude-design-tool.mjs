#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "../apps/server/agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
let callerSessionId = process.env.NOYAU_SESSION_ID;
const prompt = process.argv.slice(2).join(" ").trim();

try {
  if (!prompt) throw new Error("Usage: node scripts/claude-design-tool.mjs DEMANDE");
  // Agent-specific token (tied to its account) before the machine key; in a sandbox, the context comes from the API.
  const { token, sessions } = await agentContext({ dataDir });
  if (!token) throw new Error("Noyau token not found.");

  const cwd = path.resolve(process.cwd());
  if (!callerSessionId) {
    const candidates = Object.entries(sessions).filter(([, s]) => {
      if (!s?.cwd || s.assistant === "claude-design") return false;
      const scwd = path.resolve(s.cwd);
      return cwd === scwd || cwd.startsWith(scwd + path.sep);
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0));
      callerSessionId = candidates[0][0];
    }
  }

  const profileId = callerSessionId ? sessions[callerSessionId]?.profileId || "" : "";
  const response = await fetch(`${process.env.NOYAU_API_URL || "https://127.0.0.1:4242"}/api/agent-tools/claude-design`, {
    method: "POST",
    signal: AbortSignal.timeout(11 * 60_000),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(profileId ? { "x-noyau-profile": profileId } : {}),
    },
    body: JSON.stringify({ callerSessionId, cwd, prompt }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Noyau: error ${response.status}`);
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
