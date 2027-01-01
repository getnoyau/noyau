// SPDX-License-Identifier: AGPL-3.0-only
// Puts the application "Noyau" between launchd and Node on a Mac, and takes it away. The service file keeps everything else:
// environment, log, restart rules. Nothing here restarts Noyau unless asked.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { LABEL, unitPath } from "../platform/service-launchd.js";
import { replaceFile } from "../platform/service-file.js";
import { checkSignature, SIGNER_TEAM } from "../screen-control/drivers/macos/signed.js";
import { APP, BUNDLE_ID } from "./bundle.js";

const execFileAsync = promisify(execFile);
const domain = () => `gui/${os.userInfo().uid}`;
const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function appPaths({ home = os.homedir() } = {}) {
  const folder = path.join(home, "Library/Application Support/Noyau/app");
  return { folder, app: path.join(folder, APP), script: path.join(folder, "start.sh"), off: path.join(folder, "off"), backup: path.join(folder, "service-before.plist") };
}

// -> the service file with "/bin/sh start.sh Noyau.app" in front of Node, or unchanged when it is there already.
export function withApp(plist, { script, app }) {
  const array = /<key>ProgramArguments<\/key>\s*<array>/.exec(plist);
  const first = array && /(\s*)<string>([^<]*)<\/string>/.exec(plist.slice(array.index + array[0].length));
  if (!first) throw new Error("This service file has no program to start.");
  if (first[2] === "/bin/sh" && plist.includes(`<string>${xml(script)}</string>`)) return plist;
  if (!/(^|\/)node[\d.]*$/.test(first[2])) throw new Error("This service file does not start Node directly.");
  const at = array.index + array[0].length;
  return `${plist.slice(0, at)}${["/bin/sh", script, app].map((value) => `${first[1]}<string>${xml(value)}</string>`).join("")}${plist.slice(at)}`;
}

/** Takes a notarized zip of the application, installs it and points the service at it. */
export async function turnOn({ zip = "", home = os.homedir(), run = execFileAsync, file = unitPath({ home }), source = path.join(import.meta.dirname, "start.sh") }) {
  const paths = appPaths({ home });
  const plist = await fs.readFile(file, "utf8");
  const next = withApp(plist, paths);
  await fs.mkdir(paths.folder, { recursive: true, mode: 0o700 });
  if (zip) {
    const unpacked = await fs.mkdtemp(path.join(paths.folder, "new-"));
    try {
      await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked]);
      const app = path.join(unpacked, APP);
      await checkSignature(app, { teamId: SIGNER_TEAM, bundleId: BUNDLE_ID }, run);
      await fs.rm(paths.app, { recursive: true, force: true });
      await fs.rename(app, paths.app);
    } finally {
      await fs.rm(unpacked, { recursive: true, force: true });
    }
  }
  await checkSignature(paths.app, { teamId: SIGNER_TEAM, bundleId: BUNDLE_ID }, run);
  await fs.copyFile(source, paths.script);
  await fs.rm(paths.off, { force: true });
  if (next !== plist) {
    await fs.writeFile(paths.backup, plist, { mode: 0o600 });
    await replaceFile(file, next, (written) => run("/usr/bin/plutil", ["-lint", written]));
  }
  return { file, changed: next !== plist };
}

// The service file stays: start.sh reads this flag, so a plain restart is enough and nothing can be half rewritten.
export async function turnOff({ home = os.homedir() } = {}) {
  const paths = appPaths({ home });
  await fs.mkdir(paths.folder, { recursive: true, mode: 0o700 });
  await fs.writeFile(paths.off, "");
}

async function load({ file, run, wait }) {
  for (let attempt = 1; ; attempt += 1) {
    try { await run("/bin/launchctl", ["bootstrap", domain(), file]); return; } catch (error) {
      if (attempt >= 30) throw error;
      await wait(500);
    }
  }
}

export async function restart({ home = os.homedir(), file = unitPath({ home }), isFileChanged = false, run = execFileAsync, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  if (!isFileChanged) { await run("/bin/launchctl", ["kickstart", "-k", `${domain()}/${LABEL}`]); return; }
  // launchd reads the file again only when the job is loaded again.
  await run("/bin/launchctl", ["bootout", `${domain()}/${LABEL}`]).catch(() => {});
  try {
    await load({ file, run, wait });
  } catch (error) {
    // Noyau is unloaded at this point: the file from before the application goes back and is loaded.
    const before = await fs.readFile(appPaths({ home }).backup, "utf8").catch(() => null);
    if (before === null) throw error;
    await replaceFile(file, before);
    await load({ file, run, wait });
    throw new Error(`Noyau could not be loaded with its application (${error.message}). The service file from before is back and running.`);
  }
}
