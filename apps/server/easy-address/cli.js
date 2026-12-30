// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// `noyau easy-address status|enable|disable`: says what will change, asks once, then checks the result for real.
import fs from "node:fs/promises";
import path from "node:path";
import { listensOnLan } from "../server-config.js";
import { disable, easyState, enable, prepare, stateAfterEnable, systemFor } from "./index.js";
import { removeEasyFiles, readJournal } from "./journal.js";

const LABELS = { active: "active", partial: "partly active", off: "off" };

function report(state, log) {
  log(`Easy address: ${LABELS[state.state]}${state.url ? ` · ${state.url}` : ""}`);
  for (const reason of state.reasons || []) log(`- ${reason}`);
}

export async function easyAddressCommand({ action, dataDir, config, isWsl, name, isAccepted, isJson, confirm, log, system = systemFor({ isWsl }) }) {
  const instanceId = (await fs.readFile(path.join(dataDir, "instance-id"), "utf8").catch(() => "")).trim();
  if (action === "status") {
    const state = await easyState({ dataDir, instanceId });
    if (isJson) log(JSON.stringify(state, null, 2)); else report(state, log);
    return 0;
  }
  if (action === "disable") {
    const result = await disable({ dataDir, system });
    if (!result) { log("The easy address is already off."); return 0; }
    log(`${result.name} is off and this computer is back as it was.`);
    if (result.left.length) log(`The certificate “Noyau ${result.name}” is still in: ${result.left.join(", ")}. Remove it in that browser's certificate settings.`);
    return 0;
  }
  if (action !== "enable") throw new Error("Expected: noyau easy-address status, enable or disable.");

  const prepared = await prepare({ dataDir, system, config, name });
  const { plan, certificate, journal } = prepared;
  log(`Noyau will answer at https://${certificate.name} on this computer. This will change:`);
  for (const file of [...plan.files, ...plan.userFiles]) if (file.before !== file.after) log(`- ${file.path}`);
  for (const item of plan.packages) log(`- package ${item.name}, which adds the certificate to your browsers`);
  log(`- the browsers of this account trust a new certificate, valid for ${certificate.name} only`);
  for (const warning of plan.warnings) log(`Note: ${warning}`);
  for (const note of plan.notes || []) log(`- ${note}`);
  log("Undo at any time: noyau easy-address disable");
  if (!isAccepted && !(await confirm("Continue?"))) {
    if (!journal) await removeEasyFiles(dataDir);
    log("Canceled: nothing was changed. Use --yes when running without an interactive terminal.");
    return 1;
  }
  try { await enable({ dataDir, system, prepared }); } catch (error) {
    if (!(await readJournal(dataDir))) await removeEasyFiles(dataDir);
    throw error;
  }
  const state = await stateAfterEnable({ dataDir, instanceId });
  report(state, log);
  log("Restart your browsers once. You will need to sign in again at this address.");
  for (const note of plan.after || []) log(note);
  if (!listensOnLan(config.host)) log("Only this computer can open it: Noyau does not listen on the network (noyau config set host 0.0.0.0).");
  return state.state === "active" ? 0 : 2;
}
