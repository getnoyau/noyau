// SPDX-License-Identifier: AGPL-3.0-only
// Shared protections for the server's WebSockets (terminal, voice, public probe).

// `ws` emits "error" on a malformed frame or an oversized message; without a listener Node throws and the whole server exits.
export function guardSocket(websocket, label = "ws") {
  websocket.on("error", (error) => console.warn(`[${label}] socket closed : ${error.code || error.message}`));
  return websocket;
}

// Above HIGH bytes waiting for a slow client, the pty is paused (tmux then throttles that client); it resumes below LOW.
const OUTPUT_HIGH_WATER = 1024 * 1024;
const OUTPUT_LOW_WATER = 256 * 1024;

export function pumpTerminalOutput(websocket, terminal, { high = OUTPUT_HIGH_WATER, low = OUTPUT_LOW_WATER } = {}) {
  let paused = false;
  const drained = () => {
    if (paused && websocket.bufferedAmount <= low) { paused = false; terminal.resume(); }
  };
  return (data) => {
    if (websocket.readyState !== websocket.OPEN) return;
    websocket.send(JSON.stringify({ type: "output", data }), drained);
    if (!paused && websocket.bufferedAmount > high) { paused = true; terminal.pause(); }
  };
}

// A peer that vanished without closing (phone asleep, network cut) holds its pty and tmux client until TCP gives up.
// Only a socket that already answered a ping can be judged dead: a client that never answers is left alone.
export function startHeartbeat(server, { intervalMs = 30_000, every = setInterval, cancel = clearInterval } = {}) {
  const beat = every(() => {
    for (const websocket of server.clients) {
      if (websocket.noyauPonged && websocket.noyauAwaitingPong) { websocket.terminate(); continue; }
      if (!websocket.noyauHeartbeat) {
        websocket.noyauHeartbeat = true;
        websocket.on("pong", () => { websocket.noyauPonged = true; websocket.noyauAwaitingPong = false; });
      }
      websocket.noyauAwaitingPong = true;
      try { websocket.ping(); } catch { /* already closing */ }
    }
  }, intervalMs);
  beat?.unref?.();
  return () => cancel(beat);
}

// A page cannot see protocol pings: it sends its own to notice a link that died without a close.
export function answerPings(websocket) {
  websocket.on("message", (raw) => {
    try { if (JSON.parse(raw.toString())?.type === "ping") websocket.send(JSON.stringify({ type: "pong" })); } catch { /* not a ping */ }
  });
  return websocket;
}
