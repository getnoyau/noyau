// SPDX-License-Identifier: AGPL-3.0-only
// Desktop app reached through Noyau Connect: requests are already encrypted by the main process (protocol handler), but the
// page's WebSockets are not intercepted there, so they go through this bridge to the main process's end-to-end channel.
const bridge = () => globalThis.window?.noyauDesktop?.e2e || null;
const listeners = new Map();
let subscribed = false;

function subscribe(api) {
  if (subscribed) return;
  subscribed = true;
  api.onSocketEvent((event) => listeners.get(event?.id)?.(event));
}

class DesktopE2eSocket extends EventTarget {
  constructor(api, url, protocols) {
    super();
    Object.assign(this, { url: String(url), readyState: 0, protocol: "", extensions: "", binaryType: "blob", bufferedAmount: 0, onopen: null, onmessage: null, onclose: null, onerror: null });
    this.api = api; this.id = crypto.randomUUID();
    listeners.set(this.id, (event) => this.event(event));
    api.socketOpen(this.id, this.url, [].concat(protocols || []).map(String));
  }
  emit(type, fields = {}) {
    const event = type === "message" ? new MessageEvent("message", fields) : Object.assign(new Event(type), fields);
    this.dispatchEvent(event);
    this[`on${type}`]?.call(this, event);
  }
  event({ type, data, binary, code, reason, protocol }) {
    if (type === "open" && this.readyState === 0) { this.readyState = 1; this.protocol = protocol || ""; this.emit("open"); return; }
    if (type === "message" && this.readyState === 1) {
      if (!binary) { this.emit("message", { data: String(data) }); return; }
      const bytes = new Uint8Array(data);
      this.emit("message", { data: this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]) });
      return;
    }
    if (type === "close" || type === "error") {
      if (this.readyState === 3) return;
      this.readyState = 3; listeners.delete(this.id);
      if (type === "error") this.emit("error");
      this.emit("close", { code: code || 1006, reason: reason || "", wasClean: type === "close" && code !== 1006 });
    }
  }
  async send(data) {
    if (this.readyState === 0) throw new DOMException("WebSocket is still connecting.", "InvalidStateError");
    if (this.readyState !== 1) return;
    if (typeof data === "string") { this.api.socketSend(this.id, data); return; }
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    this.api.socketSend(this.id, bytes.slice());
  }
  close(code = 1000, reason = "") {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.api.socketClose(this.id, code, String(reason));
  }
}
for (const [index, name] of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].entries()) { DesktopE2eSocket[name] = index; DesktopE2eSocket.prototype[name] = index; }

// Returns a socket through the encrypted channel, or null when the page is not served through it.
export function desktopE2eSocket(url, protocols) {
  const api = bridge();
  if (!api) return null;
  let state;
  try { state = api.state(); } catch { return null; }
  if (!state?.active) return null;
  try { if (new URL(String(url).replace(/^ws/, "http")).origin !== state.origin) return null; } catch { return null; }
  subscribe(api);
  return new DesktopE2eSocket(api, url, protocols);
}
