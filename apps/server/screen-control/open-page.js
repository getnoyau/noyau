// SPDX-License-Identifier: AGPL-3.0-only
// Opens a page in the browser the person uses, whichever it is, for an agent that drives the real screen.
import { execFile } from "node:child_process";
import { openUrl } from "../platform/index.js";
import { heavySpawn } from "../heavy-process.js";
import { windowsEnv, windowsSide } from "./wsl.js";

const run = (command, args, env) => new Promise((resolve) => { execFile(command, args, { env, timeout: 5000 }, (error, stdout) => resolve(error ? "" : String(stdout).trim())); });
// Chrome installs two menu entries for itself: either can be the default.
const GOOGLE_CHROME = /^(google-chrome(?!-beta|-unstable)[^/]*|com\.google\.Chrome)\.desktop$/;

const execute = (command, args, env) => new Promise((resolve) => { execFile(command, args, { env, timeout: 15_000 }, (error) => resolve(!error)); });

// A service may not know its desktop, and a browser started for the agent must expose its pages to be read.
export const desktopEnv = (env) => ({ ...env, DISPLAY: env.DISPLAY || ":0", ACCESSIBILITY_ENABLED: "1", GNOME_ACCESSIBILITY: "1" });

export async function openInDefaultBrowser(url, { platformName, env = process.env, openChromeProfile = null, isNewWindow = false, ask = run, open = openUrl, spawnImpl = heavySpawn("user-browser"), wsl = platformName === "linux" ? windowsSide({ env }) : null }) {
  // Under WSL the person's browser is the Windows one. Not through cmd.exe, which reads an address as a command line.
  if (wsl?.isOn) return isNewWindow ? false : Boolean(await execute(wsl.rundll32, ["url.dll,FileProtocolHandler", url], windowsEnv(env)));
  if (platformName !== "linux") return open(url, {});
  const desktop = desktopEnv(env);
  // Google Chrome as the default browser: its profile signed in to the agent's account, as before.
  if (openChromeProfile && GOOGLE_CHROME.test(await ask("xdg-settings", ["get", "default-web-browser"], desktop))) {
    if (await openChromeProfile(url).then(() => true, () => false)) return true;
  }
  // Only Chrome is asked for a window of its own: elsewhere the page would open over the one to keep.
  if (isNewWindow) return false;
  return open(url, { spawnImpl: (command, args, options) => spawnImpl(command, args, { ...options, env: desktop }) });
}
