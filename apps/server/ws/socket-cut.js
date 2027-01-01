// SPDX-License-Identifier: AGPL-3.0-only
// What a phone says of the cut it comes back from. It comes from outside: only these words and a bounded number reach the log.
const CAUSES = new Set(["background", "heartbeat", "unacked", "network"]);
const MAX_CUT_MS = 7 * 24 * 3600_000;

/** Returns { cause, cutMs } or null. A link lost while this server was starting was cut by its restart, which the phone cannot know. */
export function readSocketCut(params, { uptimeMs = process.uptime() * 1000 } = {}) {
  const cause = params.get("cut");
  const text = params.get("cutMs") || "";
  if (!CAUSES.has(cause) || !/^\d{1,12}$/.test(text)) return null;
  const cutMs = Math.min(Number(text), MAX_CUT_MS);
  return { cause: cause !== "background" && uptimeMs < cutMs ? "server" : cause, cutMs };
}
