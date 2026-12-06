// SPDX-License-Identifier: AGPL-3.0-only
import net from "node:net";

const WILDCARD = new Set(["0.0.0.0", "::", ""]);
// Debian/Ubuntu map the machine name to 127.0.1.1 in /etc/hosts: https://<hostname>:<port> lands there.
const LOOPBACKS = ["127.0.0.1", "127.0.1.1"];

// Hosts the HTTPS port listens on: the configured one, plus loopback so the machine's own name works locally.
export function secureListenHosts(configured, { platform = process.platform } = {}) {
  const host = String(configured || "");
  if (WILDCARD.has(host)) return [{ host: host || "0.0.0.0", required: true }];
  const extras = (platform === "linux" ? LOOPBACKS : LOOPBACKS.slice(0, 1)).filter((item) => item !== host);
  return [{ host, required: true }, ...extras.map((item) => ({ host: item, required: false }))];
}

// A missing address (Wi-Fi not up yet at boot) must not crash the server: retry until the interface appears.
export function listenSecure(target, port, configured, { retryMs = 10_000, log = console, platform } = {}) {
  let closed = false;
  const listeners = secureListenHosts(configured, { platform }).map(({ host, required }) => {
    const listener = net.createServer((socket) => {
      socket.once("error", () => socket.destroy());
      target.emit("connection", socket);
    });
    let warned = false;
    listener.on("error", (error) => {
      if (!required) return;
      if (!warned) log.warn?.(`Noyau HTTPS ${host}:${port} unavailable (${error.code || error.message}), retrying every ${Math.round(retryMs / 1000)} s`);
      warned = true;
      setTimeout(() => { if (!closed) listener.listen(port, host); }, retryMs).unref?.();
    });
    listener.on("listening", () => {
      if (required) log.log?.(`Noyau HTTPS VPN: https://${host}:${listener.address()?.port ?? port}`);
    });
    listener.listen(port, host);
    return listener;
  });
  return { listeners, close: () => { closed = true; listeners.forEach((listener) => listener.close()); } };
}
