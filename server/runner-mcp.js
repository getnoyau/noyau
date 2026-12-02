// SPDX-License-Identifier: AGPL-3.0-only
import { runnerAccess } from "./runner-service.js";

// Pont MCP : un serveur MCP stdio lancé sur la machine du runner (Blender MCP, Unity MCP…) devient
// des outils des agents de Noyau. Une session stdio par ressource, partagée, avec renumérotation des requêtes.
const PROTOCOL = "2025-06-18";
const TOOLS_TTL_MS = 30_000;
const MAX_LINE = 8 * 1024 * 1024;
const NAME = /^[a-zA-Z0-9_-]{1,64}$/;
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export class McpBridge {
  constructor({ open, timeout = 60_000 }) {
    Object.assign(this, { openStream: open, timeout });
    this.pending = new Map();
    this.nextId = 1;
    this.ready = null;
    this.closed = false;
  }

  ensure() {
    if (!this.ready) {
      this.ready = this.start().catch((error) => { this.ready = null; throw error; });
    }
    return this.ready;
  }

  async start() {
    const stream = await this.openStream();
    this.stream = stream;
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE) { buffer = ""; return this.reset(new Error("Réponse MCP trop longue.")); }
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) this.receive(line);
      }
    });
    stream.on("error", () => {});
    stream.on("close", () => this.reset(new Error("Le serveur MCP du runner s'est arrêté.")));
    const info = await this.call("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "noyau-runner", version: "1" } }, stream);
    this.write({ jsonrpc: "2.0", method: "notifications/initialized" }, stream);
    this.info = info;
    return info;
  }

  write(message, stream = this.stream) { stream.write(`${JSON.stringify(message)}\n`); }

  receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id !== undefined) return this.write(rpcError(message.id, -32601, "Méthode non prise en charge par Noyau."));
    const waiter = message.id !== undefined && this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Object.assign(new Error(message.error.message || "Erreur MCP."), { rpc: message.error }));
    else waiter.resolve(message.result);
  }

  call(method, params, stream = null) {
    const send = async () => {
      const target = stream || (await this.ensure(), this.stream);
      const id = this.nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("Le serveur MCP du runner ne répond pas.")); }, this.timeout);
        timer.unref?.();
        this.pending.set(id, { resolve, reject, timer });
        this.write({ jsonrpc: "2.0", id, method, params }, target);
      });
    };
    return send();
  }

  notify(method, params) { return this.ensure().then(() => this.write({ jsonrpc: "2.0", method, params })); }

  reset(error) {
    for (const waiter of this.pending.values()) { clearTimeout(waiter.timer); waiter.reject(error); }
    this.pending.clear();
    this.ready = null;
    const stream = this.stream;
    this.stream = null;
    stream?.destroy();
  }

  close() { this.closed = true; this.reset(new Error("Pont MCP fermé.")); }
}

export class RunnerMcp {
  constructor({ service, hub }) {
    Object.assign(this, { service, hub });
    this.bridges = new Map();
    this.toolCache = new Map();
    hub.onChange((runnerId) => { if (!hub.status(runnerId).online) this.forget(runnerId); });
  }

  forget(runnerId) {
    for (const [key, bridge] of this.bridges) if (key.startsWith(`${runnerId}/`)) { bridge.close(); this.bridges.delete(key); this.toolCache.delete(key); }
  }

  // Ressources MCP joignables par ce profil : il faut le droit d'utiliser le runner, pas seulement de le voir.
  usable(profileId) {
    const found = [];
    for (const runner of this.service.list(profileId)) {
      if (!["owner", "write"].includes(runnerAccess(this.service.get(runner.id), profileId))) continue;
      if (!this.hub.status(runner.id).online) continue;
      for (const resource of runner.resources) if (resource.kind === "mcp-stdio" && !runner.disabled.includes(resource.id)) found.push({ runner, resource });
    }
    return found;
  }

  check(profileId, runnerId, resourceId) {
    const target = this.usable(profileId).find((item) => item.runner.id === runnerId && item.resource.id === resourceId);
    if (!target) throw Object.assign(new Error("Ressource MCP introuvable ou non partagée avec toi."), { statusCode: 404 });
    return target;
  }

  bridge(runnerId, resourceId) {
    const key = `${runnerId}/${resourceId}`;
    if (!this.bridges.has(key)) this.bridges.set(key, new McpBridge({ open: () => this.hub.open(runnerId, resourceId, { actor: "mcp" }) }));
    return this.bridges.get(key);
  }

  async listTools(runnerId, resourceId) {
    const key = `${runnerId}/${resourceId}`;
    const cached = this.toolCache.get(key);
    if (cached && cached.at > Date.now() - TOOLS_TTL_MS) return cached.tools;
    const tools = [];
    let cursor;
    do {
      const page = await this.bridge(runnerId, resourceId).call("tools/list", cursor ? { cursor } : {});
      tools.push(...(page?.tools || []));
      cursor = page?.nextCursor;
    } while (cursor && tools.length < 500);
    this.toolCache.set(key, { at: Date.now(), tools });
    return tools;
  }

  // Outils de toutes les ressources MCP du profil, nommés <ressource>__<outil> (suffixe du runner si deux machines partagent le même id).
  async tools(profileId) {
    const targets = this.usable(profileId);
    const counts = targets.reduce((map, item) => map.set(item.resource.id, (map.get(item.resource.id) || 0) + 1), new Map());
    const lists = await Promise.all(targets.map(async ({ runner, resource }) => {
      const prefix = counts.get(resource.id) > 1 ? `${resource.id}-${runner.id.slice(0, 4)}` : resource.id;
      try {
        const tools = await this.listTools(runner.id, resource.id);
        return tools.map((tool) => ({
          name: `${prefix}__${tool.name}`.slice(0, 64),
          title: tool.title ? `${tool.title} · ${runner.name}` : undefined,
          description: `[${resource.label} sur ${runner.name}] ${tool.description || ""}`.trim(),
          inputSchema: tool.inputSchema || { type: "object" },
          runnerId: runner.id,
          resource: resource.id,
          tool: tool.name,
        })).filter((tool) => NAME.test(tool.name));
      } catch {
        return [];
      }
    }));
    return lists.flat();
  }

  async call(profileId, name, args = {}) {
    const tool = (await this.tools(profileId)).find((item) => item.name === name);
    if (!tool) throw Object.assign(new Error(`Outil inconnu : ${name}.`), { statusCode: 404 });
    const runner = this.service.get(tool.runnerId);
    void this.service.audit({ runnerId: tool.runnerId, ownerId: runner?.ownerId, event: "mcp", resource: tool.resource, tool: tool.tool, actor: profileId });
    return this.bridge(tool.runnerId, tool.resource).call("tools/call", { name: tool.tool, arguments: args });
  }

  // Point d'entrée MCP « HTTP » d'une ressource : un client MCP externe (Claude Code, Codex…) s'y branche directement.
  async rpc(profileId, runnerId, resourceId, message) {
    this.check(profileId, runnerId, resourceId);
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(message?.id, -32600, "Invalid Request");
    const bridge = this.bridge(runnerId, resourceId);
    if (message.id === undefined) {
      if (message.method !== "notifications/initialized") await bridge.notify(message.method, message.params).catch(() => {});
      return null;
    }
    try {
      if (message.method === "initialize") return { jsonrpc: "2.0", id: message.id, result: await bridge.ensure() };
      if (message.method === "tools/call") {
        const runner = this.service.get(runnerId);
        void this.service.audit({ runnerId, ownerId: runner?.ownerId, event: "mcp", resource: resourceId, tool: String(message.params?.name || ""), actor: profileId });
      }
      return { jsonrpc: "2.0", id: message.id, result: await bridge.call(message.method, message.params) };
    } catch (error) {
      return error.rpc ? { jsonrpc: "2.0", id: message.id, error: error.rpc } : rpcError(message.id, -32603, error.message);
    }
  }

  close() { for (const bridge of this.bridges.values()) bridge.close(); this.bridges.clear(); }
}
