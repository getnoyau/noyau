// SPDX-License-Identifier: AGPL-3.0-only
// Small WebSocket-compatible wrapper over the native scoped-TLS socket plugin (iOS and Android).
import { tr } from "./i18n.js";
const originOf = (value) => { try { return new URL(String(value).replace(/^ws/, "http")).origin; } catch { return ""; } };
// iOS has always sent its terminals through the plugin. Anything else goes around the WebView only for an address the
// plugin accepts and the WebView may not: a pinned computer, or on iOS the server built into the app.
export function usesNativeSocket(url, { platform, hasAndroidSocket, iosCarriesAppSockets, pinned, bundledHome = "" }) {
  if (platform === "ios") {
    if (new URL(url, "wss://localhost").pathname.startsWith("/ws/terminal/")) return true;
    return iosCarriesAppSockets && (pinned || (Boolean(originOf(bundledHome)) && originOf(url) === originOf(bundledHome)));
  }
  return platform === "android" && hasAndroidSocket && pinned;
}
// The bridge carries text only: audio goes as base64, marked so the native side turns it back into bytes.
function message(id, data) {
  if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return { id, data: String(data) };
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return { id, data: btoa(text), binary: true };
}
export function createPinnedSocket(url, { plugin, id, states }) {
  const socket = new EventTarget(); socket.readyState = states.CONNECTING;
  let listener; let closed = false;
  const cleanup = () => { listener?.remove(); listener = null; };
  const fail = () => { if (!closed) { closed = true; socket.readyState = states.CLOSED; socket.dispatchEvent(new Event("error")); socket.dispatchEvent(new Event("close")); cleanup(); } };
  socket.send = (data) => { if (socket.readyState !== states.OPEN) throw new Error(tr("native.terminalDisconnected")); plugin.send(message(id, data)).catch(fail); };
  socket.close = () => { if (closed) return; closed = true; socket.readyState = states.CLOSED; plugin.close({ id }).catch(() => {}); cleanup(); };
  (async () => {
    try {
      listener = await plugin.addListener("socketEvent", (event) => {
        if (event.id !== id || closed) return;
        if (event.type === "open") { socket.readyState = states.OPEN; socket.dispatchEvent(new Event("open")); }
        else if (event.type === "message") socket.dispatchEvent(new MessageEvent("message", { data: event.data }));
        else if (event.type === "close") fail();
      });
      if (closed) { cleanup(); return; }
      await plugin.connect({ id, url });
      if (closed) await plugin.close({ id }).catch(() => {});
    } catch { fail(); }
  })();
  return socket;
}
