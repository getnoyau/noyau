// SPDX-License-Identifier: AGPL-3.0-only
// Minimal bridge: the server page gets native alerts; the local connect page gets server discovery.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld("noyauConnect", {
    state: () => ipcRenderer.invoke("noyau:connect-state"),
    discover: () => ipcRenderer.invoke("noyau:discover"),
    connect: (server) => ipcRenderer.invoke("noyau:connect", String(server || "")),
    forget: (server) => ipcRenderer.invoke("noyau:forget", String(server || "")),
    startLocal: () => ipcRenderer.invoke("noyau:start-local"),
    openLocalNetworkSettings: () => ipcRenderer.invoke("noyau:local-network-settings"),
  });
} else {
  contextBridge.exposeInMainWorld("noyauDesktop", {
    platform: process.platform,
    notify: (payload) => ipcRenderer.invoke("noyau:notify", payload && typeof payload === "object" ? { title: String(payload.title || ""), body: String(payload.body || ""), session: payload.session ? String(payload.session) : null, urgent: payload.urgent === true, silent: payload.silent === true } : {}),
    setBadge: (count) => ipcRenderer.invoke("noyau:badge", Number(count) || 0),
    changeServer: () => ipcRenderer.invoke("noyau:change-server"),
    // Noyau Connect end-to-end channel: state, and the page's WebSockets carried by the main process.
    e2e: {
      state: () => ipcRenderer.sendSync("noyau:e2e-state"),
      socketOpen: (id, url, protocols) => ipcRenderer.send("noyau:e2e-socket", { op: "open", id: String(id), url: String(url), protocols: Array.isArray(protocols) ? protocols.map(String) : [] }),
      socketSend: (id, data) => ipcRenderer.send("noyau:e2e-socket", { op: "send", id: String(id), data: typeof data === "string" ? data : new Uint8Array(data) }),
      socketClose: (id, code, reason) => ipcRenderer.send("noyau:e2e-socket", { op: "close", id: String(id), code: Number(code) || 1000, reason: String(reason || "") }),
      onSocketEvent: (callback) => {
        const listener = (_event, detail) => callback(detail);
        ipcRenderer.on("noyau:e2e-socket-event", listener);
        return () => ipcRenderer.removeListener("noyau:e2e-socket-event", listener);
      },
    },
    // Click on an alert or noyau:// link: the page receives { session } or { view }.
    onNavigate: (callback) => {
      const listener = (_event, detail) => callback({ session: detail?.session || null, view: detail?.view || null });
      ipcRenderer.on("noyau:navigate", listener);
      return () => ipcRenderer.removeListener("noyau:navigate", listener);
    },
  });
}
