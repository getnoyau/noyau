#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks its project's owner to read protected secrets (.env files, .data, ~/.ssh, release keys, the vault).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { client } from "./noyau-playbook.mjs";

const USAGE = `Usage:
  node scripts/noyau-secrets.mjs request "<why you need the secrets>"
       Sends an approval card to the project owner. When they approve, Noyau restarts you on the same
       conversation without the secret rules for one hour and tells you here.`;

async function main() {
  const [command, ...words] = process.argv.slice(2);
  const reason = words.join(" ").trim();
  if (command !== "request" || !reason) throw new Error(USAGE);
  const api = await client();
  const result = await api("/api/agent/secret-access", { method: "POST", body: JSON.stringify({ reason }) });
  console.log(result.message);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
