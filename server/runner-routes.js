// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { BUNDLE_SIGNATURE_FILE, RUNNER_FILES, bundleHash } from "../runner/protocol.mjs";
import { apiTokenScopeAtLeast } from "./api-tokens.js";
import { CLOSE_REVOKED } from "./runner-hub.js";

export const RUNNER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "runner");

// Empreinte « sha256//base64 » de la clé publique du certificat HTTPS de Noyau : le runner et curl l'épinglent.
export function certificatePin(pem) {
  if (!pem) return null;
  try {
    const key = new crypto.X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
    return `sha256//${crypto.createHash("sha256").update(key).digest("base64")}`;
  } catch {
    return null;
  }
}

export async function runnerBundle(dir = RUNNER_DIR) {
  const contents = {};
  for (const name of RUNNER_FILES) contents[name] = await fs.readFile(path.join(dir, name));
  // Release signature (scripts/sign-release-tag.mjs) passed through as is: runners check it against their pinned key.
  const signature = await fs.readFile(path.join(dir, BUNDLE_SIGNATURE_FILE)).catch(() => null);
  return { hash: await bundleHash(async (name) => contents[name]), contents, signature };
}

const shellQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

export function installScript({ url, pin }) {
  const tls = pin ? `--pinnedpubkey ${shellQuote(pin)} -k` : "";
  return `#!/bin/sh
# Installe le runner Noyau : une seule connexion sortante vers ${url}, aucun port ouvert sur cette machine.
set -eu
CODE="\${1:-}"
URL=${shellQuote(url)}
PIN=${shellQuote(pin || "")}
[ -n "$CODE" ] || { echo "Code d'appairage manquant (affiché dans Noyau, page Runners)." >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Node.js 18 ou plus récent est requis : https://nodejs.org" >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "Node.js 18 ou plus récent est requis." >&2; exit 1; }
if [ "$(uname)" = Darwin ]; then DEFAULT_DIR="$HOME/Library/Application Support/noyau-runner/bin"; else DEFAULT_DIR="$HOME/.local/share/noyau-runner"; fi
DIR="\${NOYAU_RUNNER_HOME:-$DEFAULT_DIR}"
mkdir -p "$DIR"
for FILE in ${RUNNER_FILES.join(" ")}; do
  curl -fsS ${tls} "$URL/api/runners/files/$FILE" -o "$DIR/$FILE.tmp"
  mv "$DIR/$FILE.tmp" "$DIR/$FILE"
done
if [ -n "$PIN" ]; then node "$DIR/noyau-runner.mjs" pair "$URL" "$CODE" --pin "$PIN"; else node "$DIR/noyau-runner.mjs" pair "$URL" "$CODE"; fi
if [ "$(uname)" = Darwin ] || command -v systemctl >/dev/null 2>&1; then
  node "$DIR/noyau-runner.mjs" install-service
else
  echo "Pas de gestionnaire de services reconnu : lance « node $DIR/noyau-runner.mjs run » au démarrage."
fi
echo "Partage un service, par exemple : node $DIR/noyau-runner.mjs share tcp ollama 127.0.0.1:11434 --protocol http --app ollama"
`;
}

const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;

// Windows : curl.exe (fourni depuis Windows 10) vérifie la même clé épinglée que sous Linux et macOS.
export function installPowerShell({ url, pin }) {
  const tls = pin ? `--pinnedpubkey ${psQuote(pin)} -k ` : "";
  return `# Installe le runner Noyau : une seule connexion sortante vers ${url}, aucun port ouvert sur cette machine.
param([Parameter(Mandatory = $true)][string]$Code)
$ErrorActionPreference = 'Stop'
$Url = ${psQuote(url)}
$Pin = ${psQuote(pin || "")}
$Node = Get-Command node -ErrorAction SilentlyContinue
if (-not $Node) { Write-Error "Node.js 18 ou plus récent est requis : https://nodejs.org"; exit 1 }
& $Node.Source -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { Write-Error "Node.js 18 ou plus récent est requis."; exit 1 }
$Dir = if ($env:NOYAU_RUNNER_HOME) { $env:NOYAU_RUNNER_HOME } else { Join-Path $env:LOCALAPPDATA 'noyau-runner' }
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
foreach ($File in @(${RUNNER_FILES.map(psQuote).join(", ")})) {
  & curl.exe -fsS ${tls}"$Url/api/runners/files/$File" -o (Join-Path $Dir "$File.tmp")
  if ($LASTEXITCODE -ne 0) { Write-Error "Téléchargement impossible : $File"; exit 1 }
  Move-Item -Force (Join-Path $Dir "$File.tmp") (Join-Path $Dir $File)
}
$Runner = Join-Path $Dir 'noyau-runner.mjs'
if ($Pin) { & $Node.Source $Runner pair $Url $Code --pin $Pin } else { & $Node.Source $Runner pair $Url $Code }
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $Node.Source $Runner install-service
Write-Host "Partage un service, par exemple : node \`"$Runner\`" share tcp ollama 127.0.0.1:11434 --protocol http --app ollama"
`;
}

// Routes publiques : appairage par code et distribution du runner. Elles passent avant l'authentification de /api.
export function runnerPublicRoutes({ service, bundle, pin = () => null }) {
  const router = express.Router();
  router.post("/pair", express.json({ limit: "8kb" }), async (request, response) => {
    try {
      const result = await service.pair(request.body?.code, request.body?.info || {}, request.ip || request.socket.remoteAddress || "");
      response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      response.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Appairage impossible." });
    }
  });
  router.get("/install.sh", (request, response) => {
    const url = `${request.protocol}://${request.get("host")}`;
    response.type("text/x-shellscript").set("Cache-Control", "no-store").send(installScript({ url, pin: pin() }));
  });
  router.get("/install.ps1", (request, response) => {
    const url = `${request.protocol}://${request.get("host")}`;
    response.type("text/plain").set("Cache-Control", "no-store").send(installPowerShell({ url, pin: pin() }));
  });
  router.get("/files/:name", async (request, response) => {
    if (request.params.name === BUNDLE_SIGNATURE_FILE) {
      const current = await bundle();
      if (!current.signature) return response.status(404).json({ error: "Paquet du runner non signé." });
      return response.type("text/plain").set("Cache-Control", "no-store").send(current.signature);
    }
    if (!RUNNER_FILES.includes(request.params.name)) return response.status(404).json({ error: "Fichier inconnu." });
    const current = await bundle();
    response.type("text/javascript").set("Cache-Control", "no-store").send(current.contents[request.params.name]);
  });
  return router;
}

const handle = (fn) => async (request, response) => {
  try { await fn(request, response); } catch (error) { response.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Erreur du runner." }); }
};

// Un jeton d'API en lecture seule voit les runners mais pas les clés qui ouvrent leurs services.
const canUse = (request) => !request.apiTokenId || apiTokenScopeAtLeast(request.apiTokenScope, "agents");

export function runnerRoutes({ service, hub, mcp = null, pin = () => null }) {
  const router = express.Router();
  const view = (runner, request) => {
    const status = hub.status(runner.id);
    const keys = canUse(request) ? service.keys(runner.id, request.profile.id) : {};
    const base = `${request.protocol}://${request.get("host")}/api/runners/${runner.id}/mcp`;
    const mcpUrls = canUse(request) && ["owner", "write"].includes(runner.access) ? Object.fromEntries(runner.resources.filter((item) => item.kind === "mcp-stdio").map((item) => [item.id, `${base}/${item.id}`])) : {};
    return { ...runner, ...status, keys, mcp: mcpUrls };
  };
  router.get("/", handle((request, response) => {
    response.json({ runners: service.list(request.profile.id).map((runner) => view(runner, request)) });
  }));
  router.get("/mcp/tools", handle(async (request, response) => {
    if (!mcp || !canUse(request)) return response.json({ tools: [] });
    response.json({ tools: (await mcp.tools(request.profile.id)).map(({ runnerId: _runner, resource: _resource, tool: _tool, ...tool }) => tool) });
  }));
  router.post("/mcp/call", express.json({ limit: "4mb" }), handle(async (request, response) => {
    if (!mcp || !canUse(request)) return response.status(403).json({ error: "Accès refusé." });
    response.json(await mcp.call(request.profile.id, String(request.body?.name || ""), request.body?.arguments || {}));
  }));
  router.post("/:id/mcp/:resource", express.json({ limit: "4mb" }), handle(async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (!mcp || !canUse(request)) return response.status(403).json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Accès refusé." } });
    const answer = (message) => mcp.rpc(request.profile.id, request.params.id, request.params.resource, message);
    if (Array.isArray(request.body)) {
      const replies = (await Promise.all(request.body.map(answer))).filter(Boolean);
      return replies.length ? response.json(replies) : response.status(202).end();
    }
    const reply = await answer(request.body);
    if (!reply) return response.status(202).end();
    response.json(reply);
  }));
  router.post("/codes", handle((request, response) => {
    const { code, expiresAt } = service.createCode(request.profile.id);
    const url = `https://${request.get("host")}`;
    const tls = pin() ? `--pinnedpubkey ${shellQuote(pin())} -k ` : "";
    const windows = `curl.exe -fsSL ${pin() ? `--pinnedpubkey ${psQuote(pin())} -k ` : ""}${url}/api/runners/install.ps1 -o "$env:TEMP\\noyau-runner.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\\noyau-runner.ps1" ${code}`;
    response.set("Cache-Control", "no-store").json({ code, expiresAt, url, pin: pin(), commands: { unix: `curl -fsSL ${tls}${url}/api/runners/install.sh | sh -s -- ${code}`, windows } });
  }));
  router.patch("/:id", express.json({ limit: "16kb" }), handle(async (request, response) => {
    const seed = service.get(request.params.id)?.keySeed;
    const runner = await service.update(request.params.id, request.profile.id, request.body || {});
    await hub.refresh(request.params.id, { rekeyed: service.get(request.params.id)?.keySeed !== seed });
    response.json(view(runner, request));
  }));
  router.delete("/:id", handle(async (request, response) => {
    await service.revoke(request.params.id, request.profile.id);
    hub.drop(request.params.id, CLOSE_REVOKED, "Runner révoqué.");
    response.json({ ok: true });
  }));
  router.get("/:id/audit", handle(async (request, response) => {
    service.require(request.params.id, request.profile.id, "owner");
    response.json({ entries: await service.history(request.params.id) });
  }));
  return router;
}
