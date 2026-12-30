// SPDX-License-Identifier: AGPL-3.0-only
// `noyau expose`: outside access mode, copy-ready commands and a real check from the public URL.
import fs from "node:fs/promises";
import path from "node:path";
import { readServerConfig, resolveServerConfig } from "./server-config.js";
import { checkAccess, exposureCommands, phoneUrl } from "./exposure.js";
import { createProbeKey } from "./probe-key.js";
import { lanAddresses } from "./setup-status.js";

const MODE_LABELS = { local: "Local network only", vpn: "VPN (Tailscale, WireGuard)", tunnel: "Tunnel without an open port (Cloudflare)", proxy: "Reverse proxy (Caddy, Nginx)", direct: "Built-in HTTPS, open port" };
const MARK = { true: "OK ", false: "FAILED", null: "WARNING" };

export function formatCheck(result) {
  const width = Math.max(...result.checks.map((check) => check.label.length));
  return [
    `Checking ${result.url}`,
    ...result.checks.map((check) => `  ${MARK[String(check.ok)].padEnd(9)} ${check.label.padEnd(width)}  ${check.detail}`),
    result.ok ? "Remote access is working." : "Access incomplete: fix the failed points, then run \"noyau expose check\" again.",
  ].join("\n");
}

export async function runExpose({ args, dataDir, log = console.log, env = process.env, lan = lanAddresses, check = checkAccess, json = false }) {
  const [action = "status", target] = args;
  const config = resolveServerConfig({ file: await readServerConfig(dataDir), env });
  const tlsExists = await fs.access(path.join(dataDir, "tls", "server-cert.pem")).then(() => true, () => false);
  const url = phoneUrl({ config, lan: lan(), securePort: !config.behindProxy && (tlsExists || config.tlsCert) ? config.httpsPort : null });
  if (action === "status") {
    log(`Mode        ${MODE_LABELS[config.exposure] || config.exposure}`);
    log(`URL         ${config.publicUrl || "(no public URL)"}`);
    log(`Phone       ${url}`);
    log(`Proxy       ${config.behindProxy ? `yes (trusted proxies: ${config.trustProxy})` : "no"}`);
    const commands = exposureCommands({ config });
    const hints = { local: null, vpn: commands.tailscaleServe, tunnel: commands.cloudflaredQuick, proxy: commands.caddy, direct: commands.certbotStandalone };
    if (hints[config.exposure]) log(`\nTo run:\n${hints[config.exposure]}`);
    log("\nChange mode: noyau config set exposure <local|vpn|tunnel|proxy|direct>; details: docs/remote-access.md");
    return 0;
  }
  if (action === "check") {
    const instanceId = (await fs.readFile(path.join(dataDir, "instance-id"), "utf8").catch(() => "")).trim();
    if (!instanceId) { log("Noyau has not started with this data folder yet: start it, then run the check again."); return 1; }
    // Same authority as the server: NOYAU_CA_CERT if the environment imposes a certificate, otherwise the data folder's.
    const localCa = await fs.readFile(env.NOYAU_CA_CERT || path.join(dataDir, "tls", "ca-cert.cer")).catch(() => null);
    const accessToken = (await fs.readFile(path.join(dataDir, "access-token"), "utf8").catch(() => "")).trim();
    const result = await check(target || url, { instanceId, mode: config.exposure, behindProxy: config.behindProxy, localCa, probeKey: accessToken ? createProbeKey(accessToken) : null });
    log(json ? JSON.stringify(result, null, 2) : formatCheck(result));
    return result.ok ? 0 : 1;
  }
  log("Usage : noyau expose [status | check [url]]");
  return 1;
}
