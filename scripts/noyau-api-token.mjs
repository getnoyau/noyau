#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Manage per-client API tokens (one token per client, per profile). Runs on the Noyau host with the master token.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const port = Number(process.env.PORT || 4242);

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const [, value] = args.splice(index, 2);
  return value ?? null;
};
const profileId = flag("--profile") || "";
const scope = flag("--scope") || "agents";
const days = flag("--days") ?? "90";
const command = (args.shift() || "help").toLowerCase();

const usage = `Usage: node scripts/noyau-api-token.mjs <commande> [--profile <id>]
- list                                   : Jetons du profil (id, client, portée, expiration, dernière utilisation).
- create "Nom client" [--scope s] [--days n]
                                         : Crée un jeton ; il n'est affiché qu'une fois.
    --scope read    lecture seule (fils, tâches, projets, usage)
            agents  + lancer et piloter des fils supervisés, gérer les tâches (défaut)
            full    + piloter les fils autonomes, veille de la machine
    --days  30 | 90 (défaut) | 365 | 0 (sans expiration)
- revoke <id>                            : Révoque un jeton.
Le profil par défaut est le profil principal. Un jeton agit comme son profil, sans accès admin, terminal, coffre ni finances.`;

async function api(pathname, options = {}) {
  const token = (await fs.readFile(path.join(dataDir, "access-token"), "utf8")).trim();
  const scheme = process.env.NOYAU_TLS_CERT ? "https" : (process.env.NOYAU_SCHEME || "https");
  const response = await fetch(`${scheme}://127.0.0.1:${port}${pathname}`, {
    ...options,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(profileId ? { "x-noyau-profile": profileId } : {}) },
  });
  if (response.status === 204) return {};
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Noyau: erreur ${response.status}`);
  return payload;
}

const SCOPE_LABEL = { read: "lecture", agents: "agents", full: "complet" };
const date = (ms) => (ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) : "jamais");

try {
  if (command === "list") {
    const { tokens } = await api("/api/auth/api-tokens");
    if (!tokens.length) console.log("Aucun jeton.");
    for (const t of tokens) {
      const expiry = t.expired ? "EXPIRÉ" : t.expiresAt ? `expire ${date(t.expiresAt)}` : "sans expiration";
      console.log(`${t.id}  ${t.name.padEnd(28)} ${(SCOPE_LABEL[t.scope] || t.scope).padEnd(8)} créé ${date(t.createdAt)}  ${expiry}  utilisé ${date(t.lastUsedAt)}`);
    }
  } else if (command === "create") {
    const name = args.join(" ").trim();
    if (!name) throw new Error("Nom du client requis.");
    const created = await api("/api/auth/api-tokens", { method: "POST", body: JSON.stringify({ name, scope, days: Number(days) }) });
    const until = created.expiresAt ? `jusqu'au ${date(created.expiresAt)}` : "sans expiration";
    if (process.stdout.isTTY) console.error(`Jeton « ${created.name} » (${created.id}), portée ${SCOPE_LABEL[created.scope]}, ${until}, profil ${created.profileId}. Copiez-le maintenant, il ne sera plus affiché :`);
    console.log(created.token);
  } else if (command === "revoke") {
    const id = args[0];
    if (!id) throw new Error("Identifiant requis.");
    await api(`/api/auth/api-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    console.log(`Révoqué : ${id}`);
  } else {
    console.log(usage);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
