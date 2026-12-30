// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// `noyau easy-address status|enable|disable`: says what will change, asks once, then checks the result for real.
import fs from "node:fs/promises";
import path from "node:path";
import { listensOnLan } from "../server-config.js";
import { changesOf, disable, easyState, enable, prepare, stateAfterEnable, systemFor, whyUnavailable } from "./index.js";
import { removeEasyFiles, readJournal } from "./journal.js";

const LABELS = { active: "active", partial: "partly active", off: "off" };

function report(state, log) {
  log(`Easy address: ${LABELS[state.state]}${state.url ? ` · ${state.url}` : ""}`);
  for (const reason of state.reasons || []) log(`- ${reason}`);
}

export async function easyAddressCommand({ action, dataDir, config, isWsl, name, isAccepted, isJson, confirm, log, system = systemFor({ isWsl }) }) {
  const instanceId = (await fs.readFile(path.join(dataDir, "instance-id"), "utf8").catch(() => "")).trim();
  if (action === "status") {
    const state = await easyState({ dataDir, instanceId, system });
    const unsupported = state.state === "off" ? await whyUnavailable({ system, config }) : null;
    if (isJson) log(JSON.stringify({ ...state, unsupported }, null, 2));
    // The installer reads this line: it only offers the address when it is "off".
    else if (unsupported) log(`Easy address: not available · ${unsupported}`);
    else report(state, log);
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
  for (const change of changesOf(prepared)) log(`- ${change}`);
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
  const state = await stateAfterEnable({ dataDir, instanceId, system });
  report(state, log);
  log("Restart your browsers once. You will need to sign in again at this address.");
  for (const note of plan.after || []) log(note);
  if (system.isLocalOnly) log("On Windows, only this computer can open it for now.");
  else if (!listensOnLan(config.host)) log("Only this computer can open it: Noyau does not listen on the network (noyau config set host 0.0.0.0).");
  return state.state === "active" ? 0 : 2;
}
