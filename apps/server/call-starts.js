// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A call that waited for a permission did not run meanwhile: it starts when that permission was last seen open.
// Kept in memory only: after a restart of the server, an older call counts from the moment it was asked for.
const MAX_REMEMBERED = 500;
/** @type {Map<string, number>} */
const lastWaitedMs = new Map();
// Some engines number their calls: two agents can have the same one.
const keyOf = (call) => `${call.id}|${call.at || 0}`;

export function rememberWait(call, now = Date.now()) {
  const key = keyOf(call);
  lastWaitedMs.delete(key);
  lastWaitedMs.set(key, now);
  if (lastWaitedMs.size > MAX_REMEMBERED) lastWaitedMs.delete(lastWaitedMs.keys().next().value ?? "");
}

/** When the call really started, or null when it never waited. */
export function startedAfterWait(call) {
  const waitedMs = lastWaitedMs.get(keyOf(call));
  if (!waitedMs || waitedMs <= (call.at || 0)) return null;
  return call.endedAt ? Math.min(waitedMs, call.endedAt) : waitedMs;
}
