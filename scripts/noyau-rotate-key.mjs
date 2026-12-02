#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Replaces a short master key with a 43-character random one, without ever printing it (D2 of the 2026-12 audit).
// The key goes to the GNOME keyring (cv-secret) and to .data/access-token; derived secrets are carried over.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rotateMasterKey, VAULT_NAME } from "../server/master-key-rotation.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const withVault = !args.has("--no-vault");

if (args.has("--help") || [...args].some((arg) => !["--dry-run", "--no-vault"].includes(arg))) {
  console.log(`Usage: node scripts/noyau-rotate-key.mjs [--dry-run] [--no-vault]
Service arrêté d'abord : systemctl --user stop noyau
  --dry-run   vérifie que tout se déchiffre avec la clé actuelle, n'écrit rien
  --no-vault  n'écrit pas la clé dans le coffre (cv-secret ${VAULT_NAME})
Ensuite : systemctl --user start noyau, reconnexion de chacun (une fois), relance des agents.
La nouvelle clé : cv-secret get ${VAULT_NAME} (ou .data/access-token).`);
  process.exit(args.has("--help") ? 0 : 2);
}
if (process.env.NOYAU_TOKEN) { console.error("NOYAU_TOKEN est défini : la clé vient de l'environnement, pas de .data/access-token. Retire-le de la configuration du service d'abord."); process.exit(1); }
if (!dryRun) {
  const state = spawnSync("systemctl", ["--user", "is-active", "noyau"], { encoding: "utf8" }).stdout?.trim();
  // The running server holds these stores in memory and would write the old sealing back over the new one.
  if (state === "active" || state === "activating") { console.error("Le service noyau tourne : arrête-le (systemctl --user stop noyau), puis relance ce script."); process.exit(1); }
}
const storeInVault = withVault ? async (value) => { execFileSync("cv-secret", ["set", VAULT_NAME], { input: `${value}\n`, stdio: ["pipe", "ignore", "inherit"] }); } : null;

try {
  const report = await rotateMasterKey({ dataDir, dryRun, storeInVault });
  const line = (label, { resealed = 0, restamped = 0, unreadable = 0, stale = 0 }) => console.log(`- ${label} : ${resealed + restamped} repris${unreadable + stale ? `, ${unreadable + stale} déjà invalides laissés tels quels` : ""}`);
  console.log(dryRun ? "Vérification (rien n'est écrit) :" : "Clé maîtresse remplacée (43 caractères, non affichée).");
  line("secrets des automatisations", report.automations);
  line("jetons OneNote", report.onenote);
  line("appareils biométriques", report.biometric);
  line("passkeys", report.passkeys);
  if (report.signingKeyRetired) console.log("- clé de signature séparée (signing-key) retirée : les sessions sont signées par la nouvelle clé");
  if (!dryRun) {
    console.log(`Sauvegarde des anciens fichiers : ${path.relative(root, report.backup)} (à supprimer une fois Noyau vérifié).`);
    console.log(withVault ? `Nouvelle clé dans le coffre : cv-secret get ${VAULT_NAME}` : "Nouvelle clé dans .data/access-token.");
    console.log("Ensuite : systemctl --user start noyau ; tout le monde se reconnecte une fois ; relance les agents.");
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
