// SPDX-License-Identifier: AGPL-3.0-only
// Point d'entrée programmatique : démarre Noyau dans le processus courant (CLI `noyau start`, future app de bureau).
// Le serveur lit sa configuration dans l'environnement : on la pose avant de charger server/index.js.
let started = null;

export function start({ port, host, dataDir, workspaceRoot, production = true } = {}) {
  if (started) return started;
  if (port !== undefined) process.env.PORT = String(port);
  if (host) process.env.HOST = host;
  if (dataDir) process.env.NOYAU_DATA_DIR = dataDir;
  if (workspaceRoot) process.env.NOYAU_WORKSPACE_ROOT = workspaceRoot;
  if (production && !process.env.NODE_ENV) process.env.NODE_ENV = "production";
  started = import("./index.js").then(async (server) => {
    const info = await server.ready;
    return { ...info, url: `${info.secure ? "https" : "http"}://localhost:${info.port}` };
  });
  return started;
}
