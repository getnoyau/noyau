// SPDX-License-Identifier: AGPL-3.0-only
// Voice events reach the listening client two ways: SSE for the web page, the mic WebSocket for the
// native app, whose WebView origin is local and cannot open the server's EventSource.
// audience() names who hears them (voice-holder.js); listeners are { profileId, clientId }.
// An action nobody heard (the page opening, a reconnecting stream after sleep or a network change) is kept REPLAY_MS and handed
// to the next stream of the same audience, once: a command said at that moment is not lost, and a tab that already got it live
// never gets it again.
export const REPLAY_MS = 15_000;
const REPLAY_MAX = 50;

export function createVoiceBroadcast({ audience, speaker = () => null, sseClients = new Map(), log = console, now = () => Date.now() } = {}) {
  const sockets = new Map();
  const unheard = [];

  const isHeardBy = (target, listener) => listener.profileId === target.profileId && (target.clientId === null || listener.clientId === target.clientId);

  function broadcast(payload, target = audience()) {
    const text = JSON.stringify(payload);
    let sse = 0;
    let ws = 0;
    const listeners = [
      ...[...sseClients].map(([client, listener]) => ({ listener, send: (said) => { client.write(`data: ${said}\n\n`); sse += 1; }, drop: () => sseClients.delete(client) })),
      ...[...sockets].filter(([socket]) => socket.readyState === 1).map(([socket, listener]) => ({ listener, send: (said) => { socket.send(said); ws += 1; }, drop: () => sockets.delete(socket) })),
    ].filter(({ listener }) => isHeardBy(target, listener));
    // A confirmed proposal is run by the window that gets it: one window alone, the one that answered, else the one that speaks.
    const isRun = payload?.type === "action" && payload.action?.action === "confirm-answer" && Boolean(payload.action.proposal);
    if (isRun) {
      const runner = payload.action.client || speaker();
      listeners.sort((left, right) => Number(right.listener.clientId === runner) - Number(left.listener.clientId === runner));
    }
    const shown = isRun ? JSON.stringify({ ...payload, action: { ...payload.action, proposal: undefined } }) : text;
    for (const { send, drop } of listeners) {
      try { send(sse + ws ? shown : text); } catch { drop(); }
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
