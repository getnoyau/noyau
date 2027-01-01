// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// /ws/remote-screen: the owner's page. It opens with the ticket of its confirmation, then sends input and receives pictures.
const OPEN_WAIT_MS = 10_000;
// Nothing but a link that stopped draining keeps this much waiting: the page's acknowledgements bound the rest.
const MAX_WAITING_BYTES = 16 * 1024 * 1024;

/** @param {{ remoteScreen: any, tickets: { use: (ticket: string, who: { profileId: string, loginId: string }) => boolean }, isEnabled: () => boolean }} deps */
export function remoteScreenSocket({ remoteScreen, tickets, isEnabled }) {
  return (/** @type {any} */ websocket, /** @type {any} */ request) => {
    const who = { profileId: request.profileId, loginId: request.loginSessionId || "" };
    let session = null;
    let isOpening = false;
    const send = (message) => { if (websocket.readyState === 1) websocket.send(JSON.stringify(message)); };
    const waiting = setTimeout(() => websocket.close(4408, "nothing to open"), OPEN_WAIT_MS);
    const viewer = {
      message: send,
      // One byte says whether it is a whole picture, four name it for the acknowledgement, then the H.264 bytes.
      picture(isKey, number, data) {
        if (websocket.readyState !== 1) return;
        if (websocket.bufferedAmount > MAX_WAITING_BYTES) return void websocket.close(1013, "too slow");
        const header = Buffer.alloc(5);
        header.writeUInt8(isKey ? 1 : 0, 0);
        header.writeUInt32BE(number >>> 0, 1);
        websocket.send(Buffer.concat([header, data]));
      },
      closed(reason) {
        send({ t: "ended", reason });
        websocket.close(1000, "ended");
      },
    };
    websocket.on("message", async (raw, isBinary) => {
      if (isBinary) return;
      let data;
      try { data = JSON.parse(String(raw)); } catch { return; }
      if (session) return session.message(data);
      if (isOpening || data?.t !== "open") return;
      clearTimeout(waiting);
      if (!isEnabled()) { send({ t: "ended", reason: "stopped" }); return websocket.close(4403, "switched off"); }
      if (!tickets.use(data.ticket, who)) { send({ t: "ended", reason: "confirm" }); return websocket.close(4401, "confirm"); }
      isOpening = true;
      try {
        session = await remoteScreen.open(viewer, { actorId: who.profileId, device: String(data.device || "").slice(0, 60), address: request.socket.remoteAddress || "", maxWidth: Math.round(Number(data.maxWidth)) || 1920 });
        // The page left while the screen was opening.
        if (websocket.readyState !== 1) await session.end("viewer-left");
      } catch (error) {
        send({ t: "ended", reason: "failed", message: error.message });
        websocket.close(1000, "failed");
      }
    });
    websocket.once("close", () => { clearTimeout(waiting); void session?.end("viewer-left"); });
  };
}
