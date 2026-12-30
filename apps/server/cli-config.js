// SPDX-License-Identifier: AGPL-3.0-only
// `noyau config`: reads and edits <data>/server.json, checks ports, then restarts the service if there is one.
import fs from "node:fs/promises";
import os from "node:os";
import { migrateListenHost, readServerConfig, resolveServerConfig, writeServerConfig, normalizeKey, parseServerValue, portFree, suggestPort, variablesOf, SERVER_KEYS } from "./server-config.js";
import { keepCopy, replaceFile } from "./platform/service-file.js";
import { serviceVariables } from "./platform/service-install.js";

const label = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const show = (value) => (value === "" ? "(vide)" : String(value));

export async function runConfig({ args, dataDir, implementation, probe = async () => null, log = console.log, env = process.env, isFree = portFree, restart = null, noRestart = false, home = os.homedir() }) {
  const [action = "list", key, ...rest] = args;
  // stderr: install.sh reads `config get host` from stdout.
  await migrateListenHost(dataDir, { env, log: (line) => console.error(line) });
  const effective = async (variables = {}) => resolveServerConfig({ file: await readServerConfig(dataDir), env: { ...env, ...variables } });
  // What the service runs with: a variable in its file wins over server.json, and install.sh asks for the port this way.
  const inService = () => serviceVariables(implementation?.service, dataDir, { home });

  if (action === "list" || action === "show") {
    const config = await effective(await inService());
    for (const name of SERVER_KEYS) log(`${label(name).padEnd(13)} ${show(config[name]).padEnd(28)} ${config.source[name] === "file" ? "server.json" : config.source[name] === "default" ? "default" : config.source[name].replace("env:", "variable ")}`);
    return 0;
  }
  if (action === "get") {
    if (!key) { log("Usage: noyau config get <setting>"); return 1; }
    log(show((await effective(await inService()))[normalizeKey(key)]));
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
  const changes = name === "exposure" && value ? { exposure: value, behindProxy: value === "tunnel" || value === "proxy" } : { [name]: value };
  await writeServerConfig(dataDir, changes);
  const after = await effective();
  const envName = String(after.source[name]).startsWith("env:") ? after.source[name].slice(4) : null;
  log(`${label(name)} = ${show(after[name])}${envName ? ` (${envName} takes precedence; unset it to use server.json)` : ""}`);
  if (noRestart) return 0;
  return applyChange({ isChanged: after[name] !== before[name], variables: Object.keys(changes).flatMap(variablesOf), dataDir, implementation, log, restart });
}

const RESTARTING = "This restarts Noyau now, for a few seconds; the agents keep running. (--no-restart saves a setting without it.)";

// A variable in the service file wins over server.json: the one of this setting goes, the rest of the file is the person's.
async function applyChange({ isChanged, variables, dataDir, implementation, log, restart }) {
  const service = implementation.service;
  const state = await service.status?.().catch(() => null);
  if (!state?.installed) {
    if (isChanged) log("Applied the next time Noyau starts.");
    return 0;
  }
  const original = await fs.readFile(state.file, "utf8").catch(() => null);
  const held = original === null ? null : service.variablesIn(original, variables);
  if (!held) log(`${state.file} could not be read: if it sets ${variables.join(" or ")}, that value wins until you remove it.`);
  if (held?.length) return removeFromService({ service, file: state.file, original, held, dataDir, log });
  if (!isChanged) return 0;
  const command = service.restartCommand?.();
  if (!command) { log("Restart Noyau to apply."); return 0; }
  log(RESTARTING);
  try { await (restart || (async () => { const { spawnRun } = await import("./cli-maintenance.js"); await spawnRun(command[0], command[1], { log }); }))(command); }
  catch (error) { log(`Restart failed (${error.message}): noyau service restart`); return 1; }
  log("Noyau restarted with the new settings.");
  return 0;
}

async function removeFromService({ service, file, original, held, dataDir, log }) {
  const names = held.join(" and ");
  if (!service.isOwn(original)) {
    log(`${file} was not written by Noyau, so it was not changed. It sets ${names}, which wins over this setting: remove ${names} there, then run noyau service restart.`);
    return 1;
  }
  const copy = await keepCopy(dataDir, file);
  log(`${file} sets ${names}, which would win over this setting: only that is removed. The file as it was: ${copy}`);
  log(RESTARTING);
  try {
    await replaceFile(file, service.withoutVariables(original, held));
    await service.reload(file);
  } catch (error) {
    await replaceFile(file, original);
    const isBack = await service.reload(file).then(() => true, () => false);
    log(`The service did not start (${error.message}). Its file is back as it was${isBack ? " and Noyau is running with it" : ": run noyau service restart"}.`);
    return 1;
  }
  log("Noyau restarted with the new settings.");
  return 0;
}
