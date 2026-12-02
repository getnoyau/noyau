// SPDX-License-Identifier: AGPL-3.0-only
// `noyau expose` : mode d'accès extérieur, commandes prêtes à copier et vérification réelle depuis l'URL publique.
import fs from "node:fs/promises";
import path from "node:path";
import { readServerConfig, resolveServerConfig } from "./server-config.js";
import { checkAccess, exposureCommands, phoneUrl } from "./exposure.js";
import { lanAddresses } from "./setup-status.js";

const MODE_LABELS = { local: "Réseau local uniquement", vpn: "VPN (Tailscale, WireGuard)", tunnel: "Tunnel sans port ouvert (Cloudflare)", proxy: "Reverse proxy (Caddy, Nginx)", direct: "HTTPS intégré, port ouvert" };
const MARK = { true: "OK ", false: "ÉCHEC", null: "ATTENTION" };

export function formatCheck(result) {
  const width = Math.max(...result.checks.map((check) => check.label.length));
  return [
    `Vérification de ${result.url}`,
    ...result.checks.map((check) => `  ${MARK[String(check.ok)].padEnd(9)} ${check.label.padEnd(width)}  ${check.detail}`),
    result.ok ? "Accès extérieur opérationnel." : "Accès incomplet : corrige les points en échec puis relance « noyau expose check ».",
  ].join("\n");
}

export async function runExpose({ args, dataDir, log = console.log, env = process.env, lan = lanAddresses, check = checkAccess, json = false }) {
  const [action = "status", target] = args;
  const config = resolveServerConfig({ file: await readServerConfig(dataDir), env });
  const tlsExists = await fs.access(path.join(dataDir, "tls", "server-cert.pem")).then(() => true, () => false);
  const url = phoneUrl({ config, lan: lan(), securePort: !config.behindProxy && (tlsExists || config.tlsCert) ? config.httpsPort : null });
  if (action === "status") {
    log(`Mode        ${MODE_LABELS[config.exposure] || config.exposure}`);
    log(`URL         ${config.publicUrl || "(aucune URL publique)"}`);
    log(`Téléphone   ${url}`);
    log(`Proxy       ${config.behindProxy ? `oui (confiance : ${config.trustProxy})` : "non"}`);
    const commands = exposureCommands({ config });
    const hints = { local: null, vpn: commands.tailscaleServe, tunnel: commands.cloudflaredQuick, proxy: commands.caddy, direct: commands.certbotStandalone };
    if (hints[config.exposure]) log(`\nÀ lancer :\n${hints[config.exposure]}`);
    log("\nChanger de mode : noyau config set exposure <local|vpn|tunnel|proxy|direct> ; détails : docs/remote-access.md");
    return 0;
  }
  if (action === "check") {
    const instanceId = (await fs.readFile(path.join(dataDir, "instance-id"), "utf8").catch(() => "")).trim();
    if (!instanceId) { log("Noyau n'a pas encore démarré avec ce dossier de données : lance-le, puis relance la vérification."); return 1; }
    // Même autorité que le serveur : NOYAU_CA_CERT si un certificat est imposé par l'environnement, sinon celle du dossier de données.
    const localCa = await fs.readFile(env.NOYAU_CA_CERT || path.join(dataDir, "tls", "ca-cert.cer")).catch(() => null);
    const result = await check(target || url, { instanceId, mode: config.exposure, behindProxy: config.behindProxy, localCa });
    log(json ? JSON.stringify(result, null, 2) : formatCheck(result));
    return result.ok ? 0 : 1;
  }
  log("Usage : noyau expose [status | check [url]]");
  return 1;
}
