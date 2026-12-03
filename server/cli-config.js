// SPDX-License-Identifier: AGPL-3.0-only
// `noyau config` : lit et modifie <data>/server.json, vérifie les ports, puis relance le service s'il existe.
import fs from "node:fs/promises";
import { migrateListenHost, readServerConfig, resolveServerConfig, writeServerConfig, normalizeKey, parseServerValue, portFree, suggestPort, SERVER_KEYS } from "./server-config.js";

const label = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const show = (value) => (value === "" ? "(vide)" : String(value));

export async function runConfig({ args, dataDir, appDir, implementation, probe = async () => null, log = console.log, env = process.env, isFree = portFree, restart = null, noRestart = false }) {
  const [action = "list", key, ...rest] = args;
  // stderr: install.sh reads `config get host` from stdout.
  await migrateListenHost(dataDir, { env, log: (line) => console.error(line) });
  const effective = async () => resolveServerConfig({ file: await readServerConfig(dataDir), env });

  if (action === "list" || action === "show") {
    const config = await effective();
    for (const name of SERVER_KEYS) log(`${label(name).padEnd(13)} ${show(config[name]).padEnd(28)} ${config.source[name] === "file" ? "server.json" : config.source[name] === "default" ? "défaut" : config.source[name].replace("env:", "variable ")}`);
    return 0;
  }
  if (action === "get") {
    if (!key) { log("Usage : noyau config get <réglage>"); return 1; }
    log(show((await effective())[normalizeKey(key)]));
    return 0;
  }
  if (action !== "set" && action !== "unset") { log("Usage : noyau config [list | get <réglage> | set <réglage> <valeur> | unset <réglage>]"); return 1; }
  if (!key || (action === "set" && !rest.length)) { log(`Usage : noyau config ${action} <réglage>${action === "set" ? " <valeur>" : ""}`); return 1; }

  const name = normalizeKey(key);
  const before = await effective();
  const value = action === "set" ? parseServerValue(name, rest.join(" ")) : null;
  if ((name === "port" || name === "httpsPort") && value !== null && value !== before[name]) {
    // A port held by the running Noyau is ours even when server.json says otherwise (e.g. a reinstall that moved it).
    const ours = await probe(value);
    if (!ours && !(await isFree(value, before.host))) {
      const suggestion = await suggestPort(value + 1, { host: before.host, skip: [before.port, before.httpsPort], isFree });
      log(`Le port ${value} est déjà utilisé sur cette machine.${suggestion ? ` Port libre proposé : noyau config set ${label(name)} ${suggestion}` : ""}`);
      return 1;
    }
  }
  // Le mode d'exposition entraîne le mode proxy : tunnel et reverse proxy terminent le HTTPS devant Noyau.
  await writeServerConfig(dataDir, name === "exposure" && value ? { exposure: value, behindProxy: value === "tunnel" || value === "proxy" } : { [name]: value });
  const after = await effective();
  const envName = String(after.source[name]).startsWith("env:") ? after.source[name].slice(4) : null;
  log(`${label(name)} = ${show(after[name])}${envName ? ` (la variable ${envName} l'emporte : retire-la pour appliquer server.json)` : ""}`);
  if (after[name] === before[name] || noRestart) return 0;
  return applyRestart({ appDir, dataDir, implementation, log, restart });
}

/** Les anciens services figeaient PORT/HOST : on les régénère (s'ils sont à Noyau) pour que server.json s'applique. */
async function applyRestart({ appDir, dataDir, implementation, log, restart }) {
  const service = implementation.service;
  const state = await service.status?.().catch(() => null);
  if (!state?.installed) { log("Appliqué au prochain démarrage de Noyau."); return 0; }
  const unit = await fs.readFile(state.file, "utf8").catch(() => "");
  if (/PORT=|<key>PORT<\/key>|HOST=|<key>HOST<\/key>/.test(unit)) {
    try { await service.install({ appDir, nodePath: process.execPath, dataDir }); log(`Service régénéré : ${state.file}`); }
    catch (error) { log(`Service non modifié (${error.message}) : mets à jour ses ports à la main.`); return 1; }
  }
  const command = service.restartCommand?.();
  if (!command) { log("Redémarre Noyau pour appliquer."); return 0; }
  try { await (restart || (async () => { const { spawnRun } = await import("./cli-maintenance.js"); await spawnRun(command[0], command[1], { log }); }))(command); }
  catch (error) { log(`Redémarrage impossible (${error.message}) : noyau service restart`); return 1; }
  log("Noyau redémarré avec les nouveaux réglages.");
  return 0;
}
