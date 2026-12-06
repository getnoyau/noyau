// SPDX-License-Identifier: AGPL-3.0-only
// Official ACP Registry client (https://agentclientprotocol.com/get-started/registry).
// Inspired by T3 Code's provider-acp-registry (MIT, T3 Tools Inc.).

const REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const CACHE_TTL_MS = 15 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

let cached = null;

function platformKey() {
  const osName = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "windows" : "linux";
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  return `${osName}-${arch}`;
}

export function normalizeAcpRegistryEntry(raw, currentPlatform = platformKey()) {
  if (!raw || typeof raw !== "object" || !raw.id || !raw.name) return null;
  const dist = raw.distribution || {};
  let command = null;
  let args = [];
  let runner = null;
  if (dist.npx?.package) {
    command = "npx";
    args = ["-y", String(dist.npx.package), ...(Array.isArray(dist.npx.args) ? dist.npx.args.map(String) : [])];
    runner = "npx";
  } else if (dist.uvx?.package) {
    command = "uvx";
    args = [String(dist.uvx.package), ...(Array.isArray(dist.uvx.args) ? dist.uvx.args.map(String) : [])];
    runner = "uvx";
  } else if (dist.binary?.[currentPlatform]?.cmd) {
    const bin = dist.binary[currentPlatform];
    command = String(bin.cmd);
    args = Array.isArray(bin.args) ? bin.args.map(String) : [];
    runner = "binary";
  }
  return {
    id: String(raw.id),
    name: String(raw.name).slice(0, 80),
    version: raw.version ? String(raw.version).slice(0, 40) : null,
    description: String(raw.description || "").slice(0, 240),
    repository: typeof raw.repository === "string" ? raw.repository : null,
    runner,
    command,
    args,
    compatible: Boolean(command),
  };
}

export async function listAcpRegistry({ fetchImpl = fetch, force = false } = {}) {
  const now = Date.now();
  if (!force && cached && now - cached.at < CACHE_TTL_MS) return cached.items;
  const response = await fetchImpl(REGISTRY_URL, {
    headers: { accept: "application/json", "user-agent": "noyau" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`ACP Registry returned HTTP ${response.status}.`);
  const payload = await response.json();
  const rawAgents = Array.isArray(payload?.agents) ? payload.agents : Array.isArray(payload) ? payload : [];
  const items = rawAgents.map((entry) => normalizeAcpRegistryEntry(entry)).filter(Boolean);
  cached = { at: now, items };
  return items;
}
