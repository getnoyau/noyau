// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of the computer's screen: opens the socket, decodes H.264 and draws each picture on the canvas.
import { nativeSocketUrl, openAppSocket } from "../native-mobile.js";

export const canDecode = () => typeof window !== "undefined" && "VideoDecoder" in window;

export async function openScreenStream({ canvas, ticket, device, maxWidth, onState }) {
  const socket = openAppSocket(await nativeSocketUrl("/ws/remote-screen"));
  socket.binaryType = "arraybuffer";
  const context = canvas.getContext("2d");
  let decoder = null;
  let codec = "";
  let wantsKey = true;
  let isDone = false;
  let started = false;
  const send = (message) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); };

  const startDecoder = () => {
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = new VideoDecoder({
      output(frame) {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) { canvas.width = frame.displayWidth; canvas.height = frame.displayHeight; }
        context.drawImage(frame, 0, 0);
        send({ t: "ack", number: frame.timestamp });
        frame.close();
        // Read by the measurements: how many pictures were drawn.
        canvas.dataset.pictures = String(Number(canvas.dataset.pictures || 0) + 1);
      },
      // Lost its place: a new decoder, from a whole picture.
      error() { wantsKey = true; startDecoder(); send({ t: "refresh" }); },
    });
    if (codec) decoder.configure({ codec, optimizeForLatency: true });
  };

  socket.onopen = () => send({ t: "open", ticket, device, maxWidth });
  socket.onmessage = ({ data }) => {
    if (isDone) return;
    if (typeof data === "string") {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message.t === "codec") { codec = message.codec; wantsKey = true; startDecoder(); }
      else if (message.t === "started") { started = true; onState({ state: "live", width: message.width, height: message.height }); }
      else if (message.t === "ended") finish(message.reason, message.message);
      else if (message.t === "clipboard") onState({ state: "clipboard", text: message.text });
      else if (message.t === "error") onState({ state: "notice", message: message.message });
      return;
    }
    const view = new DataView(data);
    const isKey = view.getUint8(0) === 1;
    if (!decoder || decoder.state !== "configured" || (wantsKey && !isKey)) return;
    wantsKey = false;
    canvas.dataset.bytes = String(Number(canvas.dataset.bytes || 0) + data.byteLength);
    decoder.decode(new EncodedVideoChunk({ type: isKey ? "key" : "delta", timestamp: view.getUint32(1), data: new Uint8Array(data, 5) }));
  };
  const finish = (reason, message = "") => {
    if (isDone) return;
    isDone = true;
    if (decoder && decoder.state !== "closed") decoder.close();
    socket.close();
    onState({ state: "ended", reason, message });
  };
  socket.onclose = () => finish(started ? "connection-lost" : "unreachable");
  return { send, close: () => finish("viewer-left") };
}
