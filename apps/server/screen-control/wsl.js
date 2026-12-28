// SPDX-License-Identifier: AGPL-3.0-only
// Noyau inside WSL2 (the standard Windows install): the screen is the Windows one, reached by starting Windows programs
// (interop). The service has no Windows folder in its PATH, so every program is named by its full path.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { isWsl } from "../platform/linux.js";

const SYSTEM32 = "/mnt/c/Windows/System32";
const SOCKETS = "/run/WSL";
const wslpath = (args) => execFileSync("wslpath", args, { encoding: "utf8", timeout: 5000 }).trim();

// The interop socket found to lead to the signed-in desktop, when the one of this process does not.
let desktopSocket = "";
export const useDesktopSocket = (socket) => { desktopSocket = socket; };
export const windowsEnv = (env = process.env) => (desktopSocket ? { ...env, WSL_INTEROP: desktopSocket } : env);

export function interopSockets({ list = () => fs.readdirSync(SOCKETS) } = {}) {
  try { return list().filter((name) => name.endsWith("_interop")).map((name) => `${SOCKETS}/${name}`); } catch { return []; }
}

// null outside a WSL distribution (a container on a WSL kernel is not one). isOn: Windows programs can be started.
export function windowsSide({ env = process.env, platform = process.platform, release = os.release(), exists = fs.existsSync, convert = wslpath } = {}) {
  if (platform !== "linux" || !isWsl(env, release) || !(env.WSL_DISTRO_NAME || exists(SOCKETS))) return null;
  let system32 = SYSTEM32;
  try { system32 = convert(["-u", "C:\\Windows\\System32"]) || SYSTEM32; } catch { /* the usual place */ }
  const powershell = `${system32}/WindowsPowerShell/v1.0/powershell.exe`;
  const isOn = exists(powershell) && ["WSLInterop", "WSLInterop-late"].some((name) => exists(`/proc/sys/fs/binfmt_misc/${name}`));
  return { isOn, system32, powershell, rundll32: `${system32}/rundll32.exe`, windowsPath: (file) => convert(["-w", file]) };
}
