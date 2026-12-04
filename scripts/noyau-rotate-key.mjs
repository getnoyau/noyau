#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Replaces a short master key with a 43-character random one, without ever printing it (D2 of the 2026-12 audit).
// The key goes to the GNOME keyring (cv-secret) and to .data/access-token; derived secrets are carried over.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rotateMasterKey, VAULT_NAME } from "../apps/server/master-key-rotation.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const withVault = !args.has("--no-vault");

if (args.has("--help") || [...args].some((arg) => !["--dry-run", "--no-vault"].includes(arg))) {
  console.log(`Usage: node scripts/noyau-rotate-key.mjs [--dry-run] [--no-vault]
Stop the service first: systemctl --user stop noyau
  --dry-run   Check that everything can be decrypted with the current key without writing anything
  --no-vault  Do not write the key to the vault (cv-secret ${VAULT_NAME})
Then run systemctl --user start noyau, have everyone reconnect once, and relaunch the agents.
The new key is in the vault (cv-secret get ${VAULT_NAME}) or .data/access-token.`);
  process.exit(args.has("--help") ? 0 : 2);
}
if (process.env.NOYAU_TOKEN) { console.error("NOYAU_TOKEN is set: the key comes from the environment, not from .data/access-token. Remove it from the service configuration first."); process.exit(1); }
if (!dryRun) {
  const state = spawnSync("systemctl", ["--user", "is-active", "noyau"], { encoding: "utf8" }).stdout?.trim();
  // The running server holds these stores in memory and would write the old sealing back over the new one.
  if (state === "active" || state === "activating") { console.error("The noyau service is running: stop it (systemctl --user stop noyau), then rerun this script."); process.exit(1); }
}
const storeInVault = withVault ? async (value) => { execFileSync("cv-secret", ["set", VAULT_NAME], { input: `${value}\n`, stdio: ["pipe", "ignore", "inherit"] }); } : null;

try {
  const report = await rotateMasterKey({ dataDir, dryRun, storeInVault });
  const line = (label, { resealed = 0, restamped = 0, unreadable = 0, stale = 0 }) => console.log(`- ${label}: ${resealed + restamped} carried over${unreadable + stale ? `, ${unreadable + stale} already invalid left as is` : ""}`);
  console.log(dryRun ? "Check (nothing is written):" : "Master key replaced (43 characters, not shown).");
  line("automation secrets", report.automations);
  line("OneNote tokens", report.onenote);
  line("biometric devices", report.biometric);
  line("passkeys", report.passkeys);
  if (report.signingKeyRetired) console.log("- separate signing key (signing-key) removed: sessions are signed by the new key");
  if (!dryRun) {
    console.log(`Backup of the old files: ${path.relative(root, report.backup)} (delete once Noyau is verified).`);
    console.log(withVault ? `New key in the vault: cv-secret get ${VAULT_NAME}` : "New key in .data/access-token.");
    console.log("Then: systemctl --user start noyau; everyone reconnects once; relaunch the agents.");
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
