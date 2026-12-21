// SPDX-License-Identifier: AGPL-3.0-only
// Voice events reach the listening client two ways: SSE for the web page, the mic WebSocket for the
// native app, whose WebView origin is local and cannot open the server's EventSource.
// audience() names who hears them (voice-holder.js); listeners are { profileId, clientId }.
// An action nobody heard (the page opening, a reconnecting stream after sleep or a network change) is kept REPLAY_MS and handed
// to the next stream of the same audience, once: a command said at that moment is not lost, and a tab that already got it live
// never gets it again.
export const REPLAY_MS = 15_000;
const REPLAY_MAX = 50;

export function createVoiceBroadcast({ audience, sseClients = new Map(), log = console, now = () => Date.now() } = {}) {
  const sockets = new Map();
  const unheard = [];

  const isHeardBy = (target, listener) => listener.profileId === target.profileId && (target.clientId === null || listener.clientId === target.clientId);

  function broadcast(payload, target = audience()) {
    const text = JSON.stringify(payload);
    const frame = `data: ${text}\n\n`;
    let sse = 0;
    let ws = 0;
    for (const [client, listener] of sseClients) {
      if (!isHeardBy(target, listener)) continue;
      try { client.write(frame); sse += 1; } catch { sseClients.delete(client); }
    }
    for (const [socket, listener] of sockets) {
      if (!isHeardBy(target, listener) || socket.readyState !== 1) continue;
      try { socket.send(text); ws += 1; } catch { sockets.delete(socket); }
    }
    if (payload?.type === "action" && sse + ws === 0) {
      unheard.push({ at: now(), target, text });
      if (unheard.length > REPLAY_MAX) unheard.shift();
    }
    // Content never logged: only the kind, the target session, the size and how many screens got it.
    if (payload?.type === "action" && payload.action?.action === "dictate") {
      const { sessionId = null, text: said = "", send = false } = payload.action;
      const line = `[voice] dictate session=${sessionId || "-"} chars=${String(said).length} send=${Boolean(send)} sse=${sse} ws=${ws}`;
      if (sse + ws) log.log(line);
      else log.warn(`${line} (no listener: text lost)`);
    }
    return { sse, ws };
  }

  // Hands the actions nobody heard to a stream that just subscribed; each one is delivered once.
  function replay(listener, send) {
    const limit = now() - REPLAY_MS;
    let delivered = 0;
    for (let index = 0; index < unheard.length;) {
      const entry = unheard[index];
      if (entry.at < limit) { unheard.splice(index, 1); continue; }
      if (!isHeardBy(entry.target, listener)) { index += 1; continue; }
      unheard.splice(index, 1);
      try { send(entry.text); delivered += 1; } catch { /* the stream is already gone */ }
    }
    return delivered;
  }

  return {
    sseClients,
    broadcast,
    replay,
    hasListener: (profileId, clientId) => [...sseClients.values(), ...sockets.values()].some((listener) => isHeardBy({ profileId, clientId }, listener)),
    addSocket(socket, profileId, clientId = "") {
      sockets.set(socket, { profileId, clientId });
      socket.on?.("close", () => sockets.delete(socket));
    },
    socketCount: () => sockets.size,
  };
}
