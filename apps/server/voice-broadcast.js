// SPDX-License-Identifier: AGPL-3.0-only
// Voice events reach the listening account two ways: SSE for the web page, the mic WebSocket for the
// native app, whose WebView origin is local and cannot open the server's EventSource.
export function createVoiceBroadcast({ owner, sseClients = new Map(), log = console } = {}) {
  const sockets = new Map();

  function broadcast(payload) {
    const profileId = owner();
    const text = JSON.stringify(payload);
    const frame = `data: ${text}\n\n`;
    let sse = 0;
    let ws = 0;
    for (const [client, clientProfile] of sseClients) {
      if (clientProfile !== profileId) continue;
      try { client.write(frame); sse += 1; } catch { sseClients.delete(client); }
    }
    for (const [socket, socketProfile] of sockets) {
      if (socketProfile !== profileId || socket.readyState !== 1) continue;
      try { socket.send(text); ws += 1; } catch { sockets.delete(socket); }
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

  return {
    sseClients,
    broadcast,
    addSocket(socket, profileId) {
      sockets.set(socket, profileId);
      socket.on?.("close", () => sockets.delete(socket));
    },
    socketCount: () => sockets.size,
  };
}
