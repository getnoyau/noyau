// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Asking for the computer's password from Administration: only where the system can show its own window to the person.
import fs from "node:fs/promises";
import os from "node:os";
import { runCommand } from "./linux.js";
import { ROOT_SHELL } from "./root-script.js";

const PKEXEC = "/usr/bin/pkexec";
const NO_DESKTOP = "Noyau cannot open the password window of this computer from here.";

/** The command that runs a script as administrator after the system's own password window. */
export const DESKTOP_ROOT = [PKEXEC, "--disable-internal-agent", ...ROOT_SHELL];

/** Why the system window cannot be shown, or null. */
export async function noDesktopReason({ platform = process.platform, run = runCommand, uid = os.userInfo().uid, exists = (file) => fs.access(file).then(() => true, () => false) } = {}) {
  const ask = (command, args) => run(command, args).then((text) => String(text).trim(), () => "");
  if (platform === "darwin") return await ask("/bin/launchctl", ["managername"]) === "Aqua" ? null : NO_DESKTOP;
  if (platform !== "linux" || !(await exists(PKEXEC))) return NO_DESKTOP;
  const session = await ask("loginctl", ["show-user", String(uid), "-p", "Display", "--value"]);
  if (!session) return NO_DESKTOP;
  const facts = await ask("loginctl", ["show-session", session, "-p", "Type", "-p", "Active", "-p", "Remote"]);
  return /^Type=(x11|wayland)$/m.test(facts) && /^Active=yes$/m.test(facts) && !/^Remote=yes$/m.test(facts) ? null : NO_DESKTOP;
}
