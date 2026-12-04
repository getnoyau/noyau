// SPDX-License-Identifier: AGPL-3.0-only
// `noyau config`: reads and edits <data>/server.json, checks ports, then restarts the service if there is one.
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
    for (const name of SERVER_KEYS) log(`${label(name).padEnd(13)} ${show(config[name]).padEnd(28)} ${config.source[name] === "file" ? "server.json" : config.source[name] === "default" ? "default" : config.source[name].replace("env:", "variable ")}`);
    return 0;
  }
  if (action === "get") {
    if (!key) { log("Usage: noyau config get <setting>"); return 1; }
    log(show((await effective())[normalizeKey(key)]));
    return 0;
  }
  if (action !== "set" && action !== "unset") { log("Usage: noyau config [list | get <setting> | set <setting> <value> | unset <setting>]"); return 1; }
  if (!key || (action === "set" && !rest.length)) { log(`Usage: noyau config ${action} <setting>${action === "set" ? " <value>" : ""}`); return 1; }

  const name = normalizeKey(key);
  const before = await effective();
  const value = action === "set" ? parseServerValue(name, rest.join(" ")) : null;
  if ((name === "port" || name === "httpsPort") && value !== null && value !== before[name]) {
    // A port held by the running Noyau is ours even when server.json says otherwise (e.g. a reinstall that moved it).
    const ours = await probe(value);
    if (!ours && !(await isFree(value, before.host))) {
      const suggestion = await suggestPort(value + 1, { host: before.host, skip: [before.port, before.httpsPort], isFree });
      log(`Port ${value} is already in use on this machine.${suggestion ? ` Suggested free port: noyau config set ${label(name)} ${suggestion}` : ""}`);
      return 1;
    }
  }
  // The exposure mode implies the proxy mode: tunnel and reverse proxy terminate HTTPS in front of Noyau.
  await writeServerConfig(dataDir, name === "exposure" && value ? { exposure: value, behindProxy: value === "tunnel" || value === "proxy" } : { [name]: value });
  const after = await effective();
  const envName = String(after.source[name]).startsWith("env:") ? after.source[name].slice(4) : null;
  log(`${label(name)} = ${show(after[name])}${envName ? ` (${envName} takes precedence; unset it to use server.json)` : ""}`);
  if (after[name] === before[name] || noRestart) return 0;
  return applyRestart({ appDir, dataDir, implementation, log, restart });
}

/** Old services froze PORT/HOST: regenerate them (if they belong to Noyau) so server.json applies. */
async function applyRestart({ appDir, dataDir, implementation, log, restart }) {
  const service = implementation.service;
  const state = await service.status?.().catch(() => null);
  if (!state?.installed) { log("Applied the next time Noyau starts."); return 0; }
  const unit = await fs.readFile(state.file, "utf8").catch(() => "");
  if (/PORT=|<key>PORT<\/key>|HOST=|<key>HOST<\/key>/.test(unit)) {
    try { await service.install({ appDir, nodePath: process.execPath, dataDir }); log(`Service regenerated: ${state.file}`); }
    catch (error) { log(`Service not modified (${error.message}): update its ports by hand.`); return 1; }
  }
  const command = service.restartCommand?.();
  if (!command) { log("Restart Noyau to apply."); return 0; }
  try { await (restart || (async () => { const { spawnRun } = await import("./cli-maintenance.js"); await spawnRun(command[0], command[1], { log }); }))(command); }
  catch (error) { log(`Restart failed (${error.message}): noyau service restart`); return 1; }
  log("Noyau restarted with the new settings.");
  return 0;
}
