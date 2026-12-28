// SPDX-License-Identifier: AGPL-3.0-only
// `noyau screen-helper install|status|remove`.
import { install, isMacScreenOff, isMacTooOld, isTestHelper, remove, status } from "./app.js";
import { releaseSource } from "./signed.js";

const AFTER_INSTALL = "Installed. Open Noyau > Settings > Agents to allow it: macOS asks only when you click there.";

export async function runScreenHelper({ action, env = process.env, log = console.log, helper = { install, remove, status }, release }) {
  const isTest = isTestHelper(env);
  if (action === "install") {
    if (isMacScreenOff(env)) { log("Screen control is turned off on this Mac (NOYAU_MAC_SCREEN=0)."); return 1; }
    if (isMacTooOld(release)) { log("Screen control on a Mac needs macOS 14 or newer."); return 1; }
    const { isRebuilt } = await helper.install({ isTest, release: releaseSource() });
    log(isRebuilt ? AFTER_INSTALL : "Already up to date.");
    return 0;
  }
  if (action === "remove") {
    const { removed } = await helper.remove({ isTest });
    log(removed ? "Removed, with its permissions." : "No screen helper to remove.");
    return 0;
  }
  if (action === "status" || !action) {
    const report = await helper.status({ isTest });
    if (!report.installed) { log("Screen helper: not installed."); return 3; }
    log(`Screen helper: installed${report.outdated ? `, older than this Noyau (noyau screen-helper install; ${report.signed ? "its permissions are kept" : "it will lose its permissions"})` : ""}.`);
    // It serves the Noyau service only, so this command is refused: that is the protection working.
    if (report.problem === "refused") log("Its permissions are shown in Noyau > Settings > Agents.");
    else if (report.permissions) log(`Screen Recording: ${report.permissions.screen ? "yes" : "no"}, Accessibility: ${report.permissions.accessibility ? "yes" : "no"}, Input Monitoring: ${report.permissions.input ? "yes" : "no"}.`);
    else log("It does not answer.");
    return 0;
  }
  log("Usage: noyau screen-helper install|status|remove");
  return 1;
}
