// SPDX-License-Identifier: AGPL-3.0-only
// Managed MCP servers catalog: global/project/thread enablement and safe import from installed agents.
// Never stores or returns secret env values — only environment variable names (T3 Code #45306 / #47948).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

function cleanEnvNames(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((n) => String(n || "").trim().toUpperCase()).filter((n) => ENV_NAME.test(n)))].slice(0, 20);
}

function normalizeServer(input = {}, existing = null) {
  const name = String(input.name ?? existing?.name ?? "").trim().slice(0, 64);
  if (!name) throw new Error("MCP server name is required.");
  const transport = (input.transport ?? existing?.transport) === "http" ? "http" : "stdio";
  const command = transport === "stdio" ? String(input.command ?? existing?.command ?? "").trim().slice(0, 240) : "";
  const args = transport === "stdio"
    ? (Array.isArray(input.args) ? input.args : existing?.args || []).map((a) => String(a).slice(0, 500)).filter(Boolean).slice(0, 30)
    : [];
  const url = transport === "http" ? String(input.url ?? existing?.url ?? "").trim().slice(0, 500) : "";
  if (transport === "stdio" && !command) throw new Error("Command is required for stdio MCP servers.");
  if (transport === "http" && !/^https?:\/\//i.test(url)) throw new Error("Valid http(s) URL is required for HTTP MCP servers.");
  return {
    id: existing?.id || `mcp-${crypto.randomBytes(6).toString("hex")}`,
    name,
    transport,
    command,
    args,
    url,
    oauth: Boolean(input.oauth ?? existing?.oauth ?? false),
    envNames: cleanEnvNames(input.envNames ?? existing?.envNames ?? []),
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : (existing?.enabled ?? true),
    scope: ["global", "projects", "threads"].includes(input.scope) ? input.scope : (existing?.scope || "global"),
    projectIds: Array.isArray(input.projectIds) ? input.projectIds.map(String).slice(0, 50) : (existing?.projectIds || []),
    source: String(input.source ?? existing?.source ?? "manual").slice(0, 32),
    updatedAt: new Date().toISOString(),
  };
}

function parseCodexTomlMcp(text) {
  const out = [];
  const sections = String(text || "").split(/^\[mcp_servers\.([^\]]+)\]\s*$/m);
  for (let i = 1; i < sections.length; i += 2) {
    const name = sections[i].replace(/^["']|["']$/g, "").trim();
    const block = sections[i + 1] || "";
    const cmd = /^\s*command\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const url = /^\s*url\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const argsRaw = /^\s*args\s*=\s*\[([^\]]*)\]/m.exec(block)?.[1] || "";
    const args = [...argsRaw.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    if (cmd) out.push({ name, transport: "stdio", command: cmd, args, source: "codex" });
    else if (url) out.push({ name, transport: "http", url, source: "codex" });
  }
  return out;
}

function parseJsonMcpMap(raw, source) {
  const map = raw?.mcpServers && typeof raw.mcpServers === "object" ? raw.mcpServers : {};
  const out = [];
  for (const [name, cfg] of Object.entries(map)) {
    if (!cfg || typeof cfg !== "object") continue;
    const envNames = cfg.env && typeof cfg.env === "object" ? Object.keys(cfg.env) : [];
    if (typeof cfg.url === "string" && /^https?:\/\//i.test(cfg.url)) {
      out.push({ name, transport: "http", url: cfg.url, oauth: Boolean(cfg.oauth || cfg.auth), envNames, source });
    } else if (typeof cfg.command === "string" && cfg.command.trim()) {
      out.push({ name, transport: "stdio", command: cfg.command.trim(), args: Array.isArray(cfg.args) ? cfg.args.map(String) : [], envNames, source });
    }
  }
  return out;
}

export class McpServersStore {
  constructor(file, { homeDir = os.homedir() } = {}) {
    this.file = file;
    this.homeDir = homeDir;
    this.servers = [];
  }

  async load() {
    try {
      const raw = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.servers = Array.isArray(raw?.servers) ? raw.servers : [];
    } catch {
      this.servers = [];
    }
    return this.servers;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ servers: this.servers }, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  list() { return this.servers; }

  async add(input) {
    const server = normalizeServer(input);
    this.servers = [...this.servers, server];
    await this.save();
    return server;
  }

  async update(id, patch) {
    const index = this.servers.findIndex((item) => item.id === id);
    if (index < 0) throw Object.assign(new Error("MCP server not found."), { statusCode: 404 });
    const updated = normalizeServer(patch, this.servers[index]);
    this.servers = this.servers.map((item, i) => (i === index ? updated : item));
    await this.save();
    return updated;
  }

  async remove(id) {
    const before = this.servers.length;
    this.servers = this.servers.filter((item) => item.id !== id);
    if (this.servers.length === before) throw Object.assign(new Error("MCP server not found."), { statusCode: 404 });
    await this.save();
    return true;
  }

  async importFromAgents() {
    const discovered = [];
    const readJson = async (file) => { try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { return null; } };
    const claude = await readJson(path.join(this.homeDir, ".claude.json"));
    if (claude) discovered.push(...parseJsonMcpMap(claude, "claude"));
    const cursor = await readJson(path.join(this.homeDir, ".cursor", "mcp.json"));
    if (cursor) discovered.push(...parseJsonMcpMap(cursor, "cursor"));
    try {
      const codexToml = await fs.readFile(path.join(this.homeDir, ".codex", "config.toml"), "utf8");
      discovered.push(...parseCodexTomlMcp(codexToml));
    } catch {}

    const existingKeys = new Set(this.servers.map((s) => `${s.name.toLowerCase()}|${s.transport}`));
    let imported = 0;
    for (const candidate of discovered) {
      const key = `${candidate.name.toLowerCase()}|${candidate.transport}`;
      if (existingKeys.has(key)) continue;
      try {
        this.servers.push(normalizeServer(candidate));
        existingKeys.add(key);
        imported += 1;
      } catch {}
    }
    if (imported) await this.save();
    return { imported, total: this.servers.length, servers: this.servers };
  }
}
