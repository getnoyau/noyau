// SPDX-License-Identifier: AGPL-3.0-only
// Réglages > Serveur (administrateur) : lit et enregistre <data>/server.json ; appliqué au prochain redémarrage.
import { SERVER_KEYS, readServerConfig, resolveServerConfig, writeServerConfig, portFree, suggestPort } from "./server-config.js";

export function registerServerConfigRoutes(app, { isAdmin, dataDir, running, env = process.env, isFree = portFree, onSaved = async () => {} }) {
  const guard = (request, response) => {
    if (isAdmin(request)) return true;
    response.status(403).json({ error: "Réservé aux administrateurs." });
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
      // Une variable d'environnement l'emporte sur le fichier : l'écran le signale au lieu de feindre un changement.
      lockedByEnv: keys.filter((key) => String(next.source[key]).startsWith("env:")),
      // Les noms acceptés s'appliquent sans redémarrage.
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
      for (const key of SERVER_KEYS) if (Object.hasOwn(body, key)) changes[key] = body[key];
      // Un port déjà pris par un autre programme ferait échouer le redémarrage : on propose le suivant libre.
      for (const key of ["port", "httpsPort"]) {
        if (changes[key] === undefined || changes[key] === "" || Number(changes[key]) === running[key]) continue;
        const wanted = Number(changes[key]);
        if (!(await isFree(wanted, changes.host || running.host))) {
          const suggestion = await suggestPort(wanted + 1, { host: changes.host || running.host, skip: [running.port, running.httpsPort], isFree });
          return response.status(409).json({ error: `Le port ${wanted} est déjà utilisé sur cette machine.`, field: key, suggestion });
        }
      }
      await writeServerConfig(dataDir, changes);
      await onSaved();
      response.json(await view());
    } catch (error) {
      if (/^(port|httpsPort|host|behindProxy|publicUrl|trustProxy|exposure|tlsCert|tlsKey|Réglage|Nom d'hôte)/.test(error.message) || /invalide|entier/.test(error.message)) return response.status(400).json({ error: error.message });
      next(error);
    }
  });
}
