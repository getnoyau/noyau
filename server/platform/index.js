// SPDX-License-Identifier: AGPL-3.0-only
// Couche plateforme : processus, mémoire, CPU, priorités, réseau, ouverture d'URL et service, par système.
// Sur un système sans équivalent, la fonction renvoie une valeur neutre (liste vide, null) : l'appelant se désactive.
import { spawn } from "node:child_process";
import * as linux from "./linux.js";
import * as darwin from "./darwin.js";
import * as win32 from "./win32.js";

const IMPLEMENTATIONS = { linux, darwin, win32 };

// NOYAU_PLATFORM sert aux tests et au diagnostic ; les autres Unix (FreeBSD…) se rabattent sur macOS (ps, pas de /proc).
export function platformFor(id = process.env.NOYAU_PLATFORM || process.platform) {
  return IMPLEMENTATIONS[id] || (id === "android" ? linux : darwin);
}

const platform = platformFor();
export default platform;
export const { name, capabilities, procRoot, TICKS_PER_SECOND } = platform;

export function openUrl(url, { implementation = platform, spawnImpl = spawn } = {}) {
  if (!/^https?:\/\//.test(String(url))) throw new Error("URL http(s) attendue");
  const [command, args] = implementation.openUrlCommand(url);
  return new Promise((resolve) => {
    const child = spawnImpl(command, args, { detached: true, stdio: "ignore" });
    child.once("error", () => resolve(false));
    child.once("spawn", () => { child.unref(); resolve(true); });
  });
}

// Ce que Noyau sait faire ici : affiché dans les réglages et le guide.
export function describe(implementation = platform) {
  return { platform: implementation.name, wsl: implementation.isWsl(), capabilities: implementation.capabilities, service: implementation.service.kind };
}
