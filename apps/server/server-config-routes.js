// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Server (administrator): reads and saves <data>/server.json; applied at the next restart.
import { LOCAL_ONLY_KEYS, SERVER_KEYS, readServerConfig, resolveServerConfig, writeServerConfig, portFree, suggestPort } from "./server-config.js";

export function registerServerConfigRoutes(app, { isAdmin, dataDir, running, env = process.env, isFree = portFree, onSaved = async () => {} }) {
  const guard = (request, response) => {
    if (isAdmin(request)) return true;
    response.status(403).json({ error: "Administrators only." });
    return false;
  };
  const view = async () => {
    const saved = await readServerConfig(dataDir);
    const next = resolveServerConfig({ file: saved, env });
    const keys = SERVER_KEYS;
    return {
      running: Object.fromEntries(keys.map((key) => [key, running[key]])),
      saved,
      next: Object.fromEntries(keys.map((key) => [key, next[key]])),
      // An environment variable wins over the file: the screen says so instead of faking a change.
      lockedByEnv: keys.filter((key) => String(next.source[key]).startsWith("env:")),
      // Accepted names apply without a restart.
      restartRequired: keys.some((key) => key !== "allowedHosts" && next[key] !== running[key]),
      restartCommand: "noyau service restart",
    };
  };
  app.get("/api/server-config", async (request, response, next) => {
    if (!guard(request, response)) return;
    try { response.set("Cache-Control", "no-store").json(await view()); } catch (error) { next(error); }
  });
  app.put("/api/server-config", async (request, response, next) => {
    if (!guard(request, response)) return;
    try {
      const body = request.body || {};
      const changes = {};
      for (const key of SERVER_KEYS) if (!LOCAL_ONLY_KEYS.has(key) && Object.hasOwn(body, key)) changes[key] = body[key];
      // A port already occupied would prevent restart; suggest the next available one.
      for (const key of ["port", "httpsPort"]) {
        if (changes[key] === undefined || changes[key] === "" || Number(changes[key]) === running[key]) continue;
        const wanted = Number(changes[key]);
        if (!(await isFree(wanted, changes.host || running.host))) {
          const suggestion = await suggestPort(wanted + 1, { host: changes.host || running.host, skip: [running.port, running.httpsPort], isFree });
          return response.status(409).json({ error: `Port ${wanted} is already in use on this machine.`, field: key, suggestion });
        }
      }
      await writeServerConfig(dataDir, changes);
      await onSaved();
      response.json(await view());
    } catch (error) {
      if (["INVALID_SERVER_SETTING", "INVALID_ALLOWED_HOST"].includes(error.code)) return response.status(400).json({ error: error.message });
      next(error);
    }
  });
}
