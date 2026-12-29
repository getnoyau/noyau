#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// For the agent started by "Create it for me": says that the key is in the vault (Noyau checks and connects it), or why not.
import "./agent-cli.mjs";
import { client } from "./noyau-playbook.mjs";

const USAGE = `Usage:
  node scripts/noyau-access.mjs status              The keys you were asked to create
  node scripts/noyau-access.mjs check <id>          The key is in the vault: Noyau tests it and connects it
  node scripts/noyau-access.mjs resume <id>         Take the work up again after waiting for the founder
  node scripts/noyau-access.mjs account <id> <which> "<account shown>"  Compare it with the one the founder named
  node scripts/noyau-access.mjs account <id> <which> "<account shown>" --founder-chose  The founder told you to use this one
  node scripts/noyau-access.mjs app <id> live|development  What the app's dashboard shows (only if your brief says so)
  node scripts/noyau-access.mjs fail <id> <reason>  You cannot finish: one plain sentence for the founder
  node scripts/noyau-access.mjs fail <id> --missing  What the service needs first does not exist (only if your brief says so)`;
const NEXT = { connected: "The key works and is connected. You are done.", "vault-locked": "The key is saved. The founder must unlock the vault to finish: they have been told. You are done." };
// Why the screen was not given back, by where it was turned off.
const SCREEN_OFF = {
  agent: "The founder turned computer control off for you, and it does not come back by itself. Ask them to turn it on: your edit window, the computer control switch at the bottom. Then resume again.",
  computer: "Computer control is turned off on this computer, and it does not come back by itself. Ask the founder to turn it on: Settings > Agent behaviour > Computer control. Then resume again.",
};
const PAUSED = "The founder stopped you: your screen control is paused. Do not retry and do not look for another way. Ask them what they want and wait: only they can let you go on, with “Let it continue” in your Screen tab or in this key's window. Then resume again.";
const compared = ({ account, named, found, matches }) => (matches
  ? `${account}: "${found}" noted. Go on.`
  : `Stop: the founder named the ${account} account "${named}", the page shows "${found}". Do nothing there. Ask with noyau-browser ask which account to use. They switch it themself: then report what the page shows. If they tell you to use this one, report it again with --founder-chose.`);
const line = ({ id, service, status, error, label }) => [id, service, status, error || label].filter(Boolean).join(" · ");

async function main([command = "status", id, ...words]) {
  if (command === "help" || command === "--help") return console.log(USAGE);
  const api = await client();
  if (command === "status") {
    const { setups } = await api("/api/agent/access-setups");
    return console.log(setups.map(line).join("\n") || "No key to create.");
  }
  const needsWords = ["fail", "account", "app"].includes(command);
  if (!id || !["check", "resume", "fail", "account", "app"].includes(command) || (needsWords && !words.length) || (command === "app" && !["live", "development"].includes(words[0]))) throw new Error(USAGE);
  const [which, ...shown] = words.filter((word) => word !== "--founder-chose");
  const asked = { app: () => ({ live: words[0] === "live" }), fail: () => (words[0] === "--missing" ? { missing: true } : { reason: words.join(" ") }), account: () => ({ account: which, found: shown.join(" "), founderChose: words.includes("--founder-chose") }) };
  const setup = await api(`/api/agent/access-setups/${encodeURIComponent(id)}/${command}`, { method: "POST", body: JSON.stringify(asked[command]?.() || {}) });
  if (command === "account" && setup.account) return console.log(compared(setup));
  if (command === "app") return console.log(`Noted: the app is ${words[0] === "live" ? "Live" : "in development mode"}. Now run check.`);
  const next = command === "resume" && setup.status === "working" ? (setup.hasScreen === false ? (setup.screen === "paused" ? PAUSED : SCREEN_OFF[setup.screenOff] || SCREEN_OFF.agent) : "You are back on it: look at the page as it is now and go on.") : NEXT[setup.status];
  console.log([line(setup), next].filter(Boolean).join("\n"));
}

main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
