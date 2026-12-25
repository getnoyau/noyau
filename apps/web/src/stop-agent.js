// SPDX-License-Identifier: AGPL-3.0-only
// Every stop button goes through the server, which presses the engine's own key and checks that the work really ended.
import { tr } from "./i18n.js";

// Longer than the server's own limit (apps/server/sessions/agent-stop.js), so its answer always wins.
const STOP_TIMEOUT_MS = 22_000;

/** @returns {Promise<{ stopped: boolean, restored?: string[], background?: number }>} */
export async function stopAgentWork(api, sessionId, body = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STOP_TIMEOUT_MS);
  try {
    return await api(`/api/sessions/${encodeURIComponent(sessionId)}/interrupt`, { method: "POST", body: JSON.stringify(body), signal: controller.signal, quiet: true });
  } catch (error) {
    throw error.status ? error : new Error(tr("conversation.stopUnreachable"));
  } finally {
    clearTimeout(timer);
  }
}

/** Same, for a button without its own message area: throws when the agent still works. */
export async function stopAgentOrFail(api, session) {
  const result = await stopAgentWork(api, session.id);
  if (result?.stopped === false) throw new Error(tr("conversation.stopFailed", session.name));
  return result;
}
