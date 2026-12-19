// SPDX-License-Identifier: AGPL-3.0-only
// A link cut without a close frame (VPN drop, sleep, network change) leaves the socket "open" for many minutes.
// The client pings; a socket that answered once and then stays silent is dead. A server that never answers is never judged.
export const HEARTBEAT_TICK_MS = 1_000;
const PING_EVERY_MS = 8_000;
const PONG_DEADLINE_MS = 6_000;
const PONG_DEADLINE_AFTER_FREEZE_MS = 3_000;
// A tick this late means the page was frozen, throttled or busy: the link is doubtful, but answers may still be queued,
// so it is asked once more and given a shorter time.
const LATE_TICK_MS = 4_000;

export function startSocketHeartbeat({ send, onDead, now = Date.now, every = setInterval, cancel = clearInterval }) {
  let isSupported = false; let pingedAt = 0; let heardAt = now(); let lastTick = now(); let isDoubtful = false; let isStopped = false;
  const stop = () => { isStopped = true; cancel(timer); };
  const ping = () => { pingedAt = now(); try { send(JSON.stringify({ type: "ping" })); } catch { /* closing: its close event reconnects */ } };
  const timer = every(() => {
    const at = now(); const isLate = at - lastTick > LATE_TICK_MS;
    lastTick = at;
    if (isLate && !isDoubtful) { isDoubtful = true; ping(); return; }
    if (!pingedAt) { if (at - heardAt >= PING_EVERY_MS) ping(); return; }
    if (isSupported && at - pingedAt >= (isDoubtful ? PONG_DEADLINE_AFTER_FREEZE_MS : PONG_DEADLINE_MS)) { stop(); onDead(); }
  }, HEARTBEAT_TICK_MS);
  ping();
  return {
    stop,
    // Any message proves the link; returns true for a pong, which the caller has nothing else to do with.
    heard(type) {
      heardAt = now(); pingedAt = 0; isDoubtful = false;
      if (type === "pong") isSupported = true;
      return type === "pong";
    },
    check() { if (!isStopped && !pingedAt) ping(); },
  };
}
