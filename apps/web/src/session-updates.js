// SPDX-License-Identifier: AGPL-3.0-only
import { reconnectDelay } from "./reconnect-backoff.js";
import { closedBySignOut } from "./signed-out.js";
import { startSocketHeartbeat } from "./socket-heartbeat.js";

// A burst of "changed" events (an agent writing, several agents at once) becomes one refresh per window.
export const CHANGE_COALESCE_MS = 300;
// Browsers open WebSockets to one server one at a time: a hung handshake here would also block the terminal.
const CONNECT_TIMEOUT_MS = 5_000;
const SOCKET_OPEN = 1;

export function startSessionUpdates({ refresh: load, open, onBack = () => {}, heartbeat: startHeartbeat = startSocketHeartbeat, interval = setInterval, cancelInterval = clearInterval, timeout = setTimeout, cancelTimeout = clearTimeout, delay = reconnectDelay, coalesceMs = CHANGE_COALESCE_MS }) {
  let disposed = false; let socket = null; let timer = null; let retry = null; let attempts = 0; let ready = false; let pending = null; let heartbeat = null; let connecting = null; let connectTimer = null; let wasLost = false; let isLoading = false; let loadAgain = false;
  // One read at a time: during an outage, a poll every 5 s would otherwise pile up requests that never answer.
  const refresh = ({ isPoll = false } = {}) => {
    if (isLoading) { loadAgain ||= !isPoll; return; }
    const loaded = load();
    if (!loaded?.finally) return;
    isLoading = true;
    void loaded.catch(() => {}).finally(() => { isLoading = false; if (loadAgain && !disposed) { loadAgain = false; refresh(); } });
  };
  const changed = () => {
    if (pending) return;
    pending = timeout(() => { pending = null; if (!disposed) refresh(); }, coalesceMs);
  };
  const poll = (ms) => { cancelInterval(timer); timer = interval(() => refresh({ isPoll: true }), ms); };
  const reconnect = () => {
    if (disposed || retry) return;
    retry = timeout(() => { retry = null; void connect(); }, delay(attempts++));
  };
  const disconnected = () => {
    if (disposed) return;
    socket = null; wasLost = true; heartbeat?.stop(); cancelTimeout(connectTimer);
    if (ready) { ready = false; poll(5000); refresh(); }
    reconnect();
  };
  // Without waiting for the backoff; a handshake already under way is abandoned, never doubled.
  const connectNow = () => {
    attempts = 0; cancelTimeout(retry); retry = null; cancelTimeout(connectTimer);
    const stale = socket; socket = null;
    try { stale?.close(); } catch { /* already closed */ }
    void connect();
  };
  const drop = (target) => { if (socket !== target) return; disconnected(); try { target.close(); } catch { /* already closed */ } };
  const connect = async () => {
    const attempt = {}; connecting = attempt;
    try {
      const next = await open();
      if (disposed || connecting !== attempt) { next.close(); return; }
      socket = next;
      connectTimer = timeout(() => { if (next.readyState !== SOCKET_OPEN) drop(next); }, CONNECT_TIMEOUT_MS);
      next.addEventListener("open", () => {
        if (socket !== next) return;
        cancelTimeout(connectTimer);
        heartbeat = startHeartbeat({ send: (data) => next.send(data), onDead: () => { drop(next); connectNow(); } });
      });
      next.addEventListener("message", (event) => {
        if (disposed || socket !== next) return;
        cancelTimeout(connectTimer);
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (heartbeat?.heard(message.type)) return;
        if (message.type === "ready") {
          ready = true; attempts = 0; poll(60_000);
          if (wasLost) { wasLost = false; onBack(); }
          refresh();
        }
        else if (message.type === "changed" && ready) changed();
      });
      next.addEventListener("close", (event) => {
        if (socket !== next) return;
        if (closedBySignOut(event)) { socket = null; heartbeat?.stop(); cancelTimeout(connectTimer); return; }
        disconnected();
      });
      next.addEventListener("error", () => drop(next));
    } catch { if (connecting === attempt) reconnect(); }
  };
  refresh(); poll(5000); void connect();
  const stop = () => { disposed = true; heartbeat?.stop(); cancelInterval(timer); cancelTimeout(retry); cancelTimeout(pending); cancelTimeout(connectTimer); socket?.close(); };
  // The server answers again, or the page wakes up: an open socket proves itself, anything else starts over now.
  stop.reconnectNow = () => {
    if (disposed) return;
    if (socket?.readyState === SOCKET_OPEN) { heartbeat?.check(); return; }
    connectNow();
  };
  return stop;
}
