// SPDX-License-Identifier: AGPL-3.0-only
import { reconnectDelay } from "./reconnect-backoff.js";

// A burst of "changed" events (an agent writing, several agents at once) becomes one refresh per window.
export const CHANGE_COALESCE_MS = 300;

export function startSessionUpdates({ refresh, open, interval = setInterval, cancelInterval = clearInterval, timeout = setTimeout, cancelTimeout = clearTimeout, delay = reconnectDelay, coalesceMs = CHANGE_COALESCE_MS }) {
  let disposed = false; let socket = null; let timer = null; let retry = null; let attempts = 0; let ready = false; let pending = null;
  const changed = () => {
    if (pending) return;
    pending = timeout(() => { pending = null; if (!disposed) refresh(); }, coalesceMs);
  };
  const poll = (ms) => { cancelInterval(timer); timer = interval(refresh, ms); };
  const reconnect = () => {
    if (disposed || retry) return;
    retry = timeout(() => { retry = null; void connect(); }, delay(attempts++));
  };
  const disconnected = () => {
    if (disposed) return;
    socket = null;
    if (ready) { ready = false; poll(5000); refresh(); }
    reconnect();
  };
  const connect = async () => {
    try {
      const next = await open();
      if (disposed) { next.close(); return; }
      socket = next;
      next.addEventListener("message", (event) => {
        if (disposed || socket !== next) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === "ready") { ready = true; attempts = 0; poll(60_000); refresh(); }
        else if (message.type === "changed" && ready) changed();
      });
      next.addEventListener("close", () => { if (socket === next) disconnected(); });
      next.addEventListener("error", () => { if (socket === next) next.close(); });
    } catch { reconnect(); }
  };
  refresh(); poll(5000); void connect();
  return () => { disposed = true; cancelInterval(timer); cancelTimeout(retry); cancelTimeout(pending); socket?.close(); };
}
