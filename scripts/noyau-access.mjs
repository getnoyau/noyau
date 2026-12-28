#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// For the agent started by "Create it for me": says that the key is in the vault (Noyau checks and connects it), or why not.
import "./agent-cli.mjs";
import { client } from "./noyau-playbook.mjs";

const USAGE = `Usage:
  node scripts/noyau-access.mjs status              The keys you were asked to create
  node scripts/noyau-access.mjs check <id>          The key is in the vault: Noyau tests it and connects it
  node scripts/noyau-access.mjs resume <id>         Take the work up again after waiting for the founder
  node scripts/noyau-access.mjs fail <id> <reason>  You cannot finish: one plain sentence for the founder
  node scripts/noyau-access.mjs fail <id> --missing  What the service needs first does not exist (only if your brief says so)`;
const NEXT = { connected: "The key works and is connected. You are done.", "vault-locked": "The key is saved. The founder must unlock the vault to finish: they have been told. You are done." };
const line = ({ id, service, status, error, label }) => [id, service, status, error || label].filter(Boolean).join(" · ");

async function main([command = "status", id, ...words]) {
  if (command === "help" || command === "--help") return console.log(USAGE);
  const api = await client();
  if (command === "status") {
    const { setups } = await api("/api/agent/access-setups");
    return console.log(setups.map(line).join("\n") || "No key to create.");
  }
  if (!id || !["check", "resume", "fail"].includes(command) || (command === "fail" && !words.length)) throw new Error(USAGE);
  const setup = await api(`/api/agent/access-setups/${encodeURIComponent(id)}/${command}`, { method: "POST", body: JSON.stringify(command === "fail" ? words[0] === "--missing" ? { missing: true } : { reason: words.join(" ") } : {}) });
  const next = command === "resume" && setup.status === "working" ? (setup.hasScreen === false ? "Your screen right could not be given back: ask the founder to turn computer control on for you, then resume again." : "You are back on it: look at the page as it is now and go on.") : NEXT[setup.status];
  console.log([line(setup), next].filter(Boolean).join("\n"));
}

main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
