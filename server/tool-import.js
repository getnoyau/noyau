// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const existsDir = async (dir) => {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
};

const readJsonSafe = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
};

const readTextSafe = async (file) => {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return "";
  }
};

function addProject(map, { path: rawPath, name, source, mcpServers = [] }) {
  const clean = typeof rawPath === "string" ? path.resolve(rawPath.trim()) : "";
  if (!clean || clean === "/") return;
  const existing = map.get(clean);
  if (existing) {
    if (!existing.sources.includes(source)) existing.sources.push(source);
    for (const s of mcpServers) if (!existing.mcpServers.includes(s)) existing.mcpServers.push(s);
    return;
  }
  map.set(clean, {
    path: clean,
    name: String(name || path.basename(clean) || clean).slice(0, 80),
    sources: [source],
    mcpServers: [...new Set(mcpServers)].slice(0, 20),
  });
}

function addProvider(map, { name, kind = "openai", baseUrl, models = [], source, hasApiKey = false }) {
  const cleanUrl = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
  if (map.has(cleanUrl)) return;
  map.set(cleanUrl, {
    name: String(name || new URL(cleanUrl).host).slice(0, 60),
    kind: kind === "anthropic" ? "anthropic" : "openai",
    baseUrl: cleanUrl,
    models: Array.isArray(models) ? models.map(String).filter(Boolean).slice(0, 40) : [],
    hasApiKey: Boolean(hasApiKey),
    source,
  });
}

function extractPathsFromObject(node, found = []) {
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    for (const item of node) extractPathsFromObject(item, found);
    return found;
  }
  const candidate = node.cwd || node.path || node.root || node.repoPath || node.workspacePath;
  if (typeof candidate === "string" && candidate.startsWith("/")) {
    found.push({ path: candidate, name: node.name || node.title });
  }
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("/") && value && typeof value === "object") {
      found.push({ path: key, name: value.name });
    } else if (value && typeof value === "object") {
      extractPathsFromObject(value, found);
    }
  }
  return found;
}

export function parseOpenWebUiExport(raw, source = "Open WebUI") {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const providers = new Map();
  const notes = [];
  const entries = Array.isArray(data) ? data : [data].filter(Boolean);

  for (const item of entries) {
    if (!item || typeof item !== "object") continue;

    // Prompts / System instructions / Modelfiles
    if (typeof item.command === "string" && typeof item.content === "string") {
      notes.push({
        title: String(item.title || item.command).slice(0, 120),
        content: `# ${item.title || item.command}\n\n${item.content}`,
        source,
        kind: "prompt",
      });
    }
    if (item.info?.params?.system || item.params?.system) {
      const sys = item.info?.params?.system || item.params?.system;
      const title = item.info?.name || item.name || item.id || "Modèle personnalisé";
      notes.push({
        title: `Prompt · ${String(title).slice(0, 100)}`,
        content: `# ${title}\n\n${String(sys)}`,
        source,
        kind: "prompt",
      });
    }

    // Endpoints / Ollama / OpenAI URLs
    const baseUrls = [
      ...(Array.isArray(item.OPENAI_API_BASE_URLS) ? item.OPENAI_API_BASE_URLS : []),
      ...(Array.isArray(item.OLLAMA_BASE_URLS) ? item.OLLAMA_BASE_URLS : []),
      item.OPENAI_API_BASE_URL,
      item.OLLAMA_BASE_URL,
      item.baseUrl,
    ].filter(Boolean);
    for (const url of baseUrls) {
      addProvider(providers, { baseUrl: String(url), source });
    }

    // Exported chats -> archive as clean Markdown notes
    const chat = item.chat || (Array.isArray(item.messages) ? item : null);
    if (chat && Array.isArray(chat.messages) && chat.messages.length > 0) {
      const title = String(item.title || chat.title || "Discussion Open WebUI").slice(0, 120);
      const body = chat.messages
        .map((m) => `### ${m.role === "assistant" ? "Assistant" : "Utilisateur"}\n\n${String(m.content || "").trim()}`)
        .join("\n\n---\n\n");
      if (body.trim()) {
        notes.push({ title, content: `# ${title}\n\n${body}`, source, kind: "chat" });
      }
    }
  }

  return {
    sources: notes.length || providers.size ? [source] : [],
    projects: [],
    providers: [...providers.values()],
    notes: notes.slice(0, 200),
  };
}

export async function scanLocalToolConfigs({ homeDir = os.homedir(), existingProjects = [], existingProviders = [] } = {}) {
  const projectMap = new Map();
  const providerMap = new Map();
  const notes = [];
  const sources = new Set();

  // 1. T3 Code
  for (const dir of [path.join(homeDir, ".t3"), path.join(homeDir, ".t3code"), path.join(homeDir, ".config", "t3code")]) {
    if (!(await existsDir(dir))) continue;
    sources.add("T3 Code");
    for (const file of ["config.json", "state.json", "projects.json", "settings.json"]) {
      const json = await readJsonSafe(path.join(dir, file));
      if (!json) continue;
      for (const entry of extractPathsFromObject(json)) {
        addProject(projectMap, { ...entry, source: "T3 Code" });
      }
    }
  }

  // 2. Paseo
  for (const dir of [path.join(homeDir, ".paseo"), path.join(homeDir, ".config", "paseo")]) {
    if (!(await existsDir(dir))) continue;
    sources.add("Paseo");
    for (const file of ["config.json", "state.json", "projects.json"]) {
      const json = await readJsonSafe(path.join(dir, file));
      if (!json) continue;
      for (const entry of extractPathsFromObject(json)) {
        addProject(projectMap, { ...entry, source: "Paseo" });
      }
    }
  }

  // 3. Claude Code (~/.claude.json)
  const claudeJson = await readJsonSafe(path.join(homeDir, ".claude.json"));
  if (claudeJson && typeof claudeJson === "object") {
    const claudeProjects = claudeJson.projects && typeof claudeJson.projects === "object" ? Object.entries(claudeJson.projects) : [];
    const globalMcp = claudeJson.mcpServers && typeof claudeJson.mcpServers === "object" ? Object.keys(claudeJson.mcpServers) : [];
    if (claudeProjects.length || globalMcp.length) sources.add("Claude Code");
    for (const [p, cfg] of claudeProjects) {
      const localMcp = cfg?.mcpServers && typeof cfg.mcpServers === "object" ? Object.keys(cfg.mcpServers) : [];
      addProject(projectMap, { path: p, source: "Claude Code", mcpServers: [...globalMcp, ...localMcp] });
    }
  }

  // 4. Codex (~/.codex/config.toml)
  const codexToml = await readTextSafe(path.join(homeDir, ".codex", "config.toml"));
  if (codexToml) {
    const matches = [...codexToml.matchAll(/^\[projects\."([^"]+)"\]/gm)];
    if (matches.length) sources.add("Codex");
    for (const [, p] of matches) addProject(projectMap, { path: p, source: "Codex" });
  }

  // Filter to directories that actually exist on disk and aren't already in Noyau
  const existingCwds = new Set(existingProjects.map((p) => path.resolve(String(p.cwd || ""))));
  const projects = [];
  for (const item of projectMap.values()) {
    if (existingCwds.has(item.path)) continue;
    if (await existsDir(item.path)) projects.push(item);
  }

  const existingUrls = new Set(existingProviders.map((p) => String(p.baseUrl || "").replace(/\/+$/, "")));
  const providers = [...providerMap.values()].filter((p) => !existingUrls.has(p.baseUrl));

  return { sources: [...sources], projects, providers, notes };
}
