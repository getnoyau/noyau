#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// UserPromptSubmit hook: hands the request to Noyau, which sorts it with its local model.
// The agent no longer carries the tracking, and its prompt is not weighed down.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "./agent-context.js";
import { HOOK_TEXT_BUDGET, WAKE_LINE, hookContext } from "./sessions/inbox-line.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const BASE = process.env.NOYAU_API_URL || process.env.NOYAU_URL || "https://127.0.0.1:4242";

async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    return {};
  }
}

function trackable(prompt) {
  const text = String(prompt || "").trim();
  // Commands and very short messages describe neither a change nor a bug.
  return Boolean(text) && !text.startsWith("/") && !/^(?:(?:ok|merci|oui|non|salut|bonjour|thanks|yes|no|hi|hello)[.! ]*)+$/i.test(text) && !/^tu réponds comme un modèle de complétion|^\[(?:message inter-agent|check\]|incident\]|contrôle\])|\n\[SYSTEM\]\n/i.test(text);
}

// The line Noyau types to an agent with messages waiting: they are joined to it, whole ones only. Any failure leaves
// the line alone, and it names the command that reads them.
async function joinInbox() {
  const sessionId = process.env.NOYAU_SESSION_ID;
  if (!sessionId || (process.env.CLAUDE_CODE_ENTRYPOINT && process.env.CLAUDE_CODE_ENTRYPOINT !== "cli")) return;
  const { token, sessions } = await agentContext({ dataDir, apiUrl: BASE, masterToken: true });
  if (!token) return;
  const profileId = sessions[sessionId]?.profileId || "";
  const response = await fetch(`${BASE}/api/agent-tools/inbox`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(profileId ? { "x-noyau-profile": profileId } : {}) },
    body: JSON.stringify({ callerSessionId: sessionId, by: "hook", maxChars: HOOK_TEXT_BUDGET }),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return;
  const box = await response.json();
  if (!box.messages?.length && !box.left) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: hookContext(box) } }));
}

async function main() {
  const input = await readInput();
  // Never on the person's own message: only on the exact line.
  if (String(input.prompt || "").trim() === WAKE_LINE) return joinInbox();
  if (!trackable(input.prompt)) return;

  // In the sandbox, .data is masked: the context comes from the API with the agent's own token.
  const { token, sessions, projects } = await agentContext({ dataDir, apiUrl: BASE, projects: true, masterToken: true });
  if (!token) return;

  // Only an agent launched by Noyau carries NOYAU_SESSION_ID: a claude -p from a script or a timer
  // running in the same folder is not a founder's request and must not attach anything to the project.
  const exact = sessions[process.env.NOYAU_SESSION_ID];
  const owner = exact ? [process.env.NOYAU_SESSION_ID, exact] : null;
  if (!owner) return;
  // A claude -p launched from the agent's terminal inherits NOYAU_SESSION_ID: only the interactive CLI counts.
  if (process.env.CLAUDE_CODE_ENTRYPOINT && process.env.CLAUDE_CODE_ENTRYPOINT !== "cli") return;
  const profileId = owner[1].profileId || "";
  const projectId = owner?.[1]?.projectId || null;
  // Reporting can be turned off per agent and per project: a single "no" is enough to stop tracking.
  if (owner?.[1]?.todoTracking === false) return;
  if (projectId && projects[projectId]?.todoTracking === false) return;

  // Noyau sorts the request with its local model and answers at once:
  // nothing is injected into the prompt, so tracking costs no token.
  await fetch(`${BASE}/api/todos/triage`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(profileId ? { "x-noyau-profile": profileId } : {}),
    },
    body: JSON.stringify({ text: input.prompt, projectId, sessionId: owner[0] }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

main().catch(() => {});
