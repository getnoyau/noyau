// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";

const source = process.argv[2];
const dataDir = process.env.NOYAU_DATA_DIR || new URL("../.data", import.meta.url).pathname;
const sessionId = process.env.NOYAU_SESSION_ID || null;

if (!sessionId) process.exit(0);
// A `claude -p` launched by the agent inherits NOYAU_SESSION_ID: it must not replace the agent's conversation.
if (source === "claude" && process.env.CLAUDE_CODE_ENTRYPOINT && process.env.CLAUDE_CODE_ENTRYPOINT !== "cli") process.exit(0);

async function stdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

try {
  const raw = source === "codex" ? process.argv[3] : await stdin();
  const event = JSON.parse(raw || "{}");
  const compactEvent = source === "codex"
    ? { type: event.type, "thread-id": event["thread-id"], "last-assistant-message": event["last-assistant-message"] }
    : {
        hook_event_name: event.hook_event_name,
        transcript_path: event.transcript_path,
        session_id: event.session_id,
        last_assistant_message: event.last_assistant_message,
        title: event.title,
        message: event.message,
        notification_type: event.notification_type,
        // Why the session starts: startup, resume, clear or compact.
        ...(event.hook_event_name === "SessionStart" ? { source: event.source } : {}),
        // Auto mode refused an action. The command itself stays out: it may hold a secret.
        ...(event.hook_event_name === "PermissionDenied" ? { tool_name: event.tool_name, reason: event.reason } : {}),
      };
  // In the sandbox, .data is hidden: the agent reports with its own token.
  const token = process.env.NOYAU_SANDBOX === "1" ? process.env.NOYAU_AGENT_TOKEN : (await fs.readFile(`${dataDir}/access-token`, "utf8")).trim();
  if (!token) throw new Error("jeton absent");
  const response = await fetch(`${(process.env.NOYAU_API_URL || "http://127.0.0.1:4242").replace(/^https:/, "http:")}/api/hooks/notify`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ source, sessionId, event: compactEvent }),
    signal: AbortSignal.timeout(3000),
  });
  // Claude reads this output only for the events that accept context.
  if (compactEvent.source === "compact") {
    const { additionalContext } = await response.json();
    if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
  }
} catch {
  // Notification hook is best-effort: never block or fail the agent turn
}
