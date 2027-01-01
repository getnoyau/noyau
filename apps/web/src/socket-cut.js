// SPDX-License-Identifier: AGPL-3.0-only
// Why the live link of an agent was cut and for how long, told to the server's log when it opens again. It never delays a reconnection.
export function createSocketCut({ now = Date.now } = {}) {
  let cut = null;
  let hiddenSinceMs = 0;
  return {
    hidden() { hiddenSinceMs ||= now(); },
    visible() {
      // A cut that began before the person left the app: the time away is not part of it.
      if (hiddenSinceMs && cut && cut.sinceMs < hiddenSinceMs) cut.sinceMs += now() - hiddenSinceMs;
      hiddenSinceMs = 0;
    },
    /** cause: "heartbeat", "unacked", "network" or "background". The first one counts; behind another app it is always the background. */
    begin(cause) { cut ||= hiddenSinceMs ? { cause: "background", sinceMs: hiddenSinceMs } : { cause, sinceMs: now() }; },
    query() { return cut ? { cut: cut.cause, cutMs: String(Math.max(0, now() - cut.sinceMs)) } : {}; },
    end() { cut = null; },
  };
}
