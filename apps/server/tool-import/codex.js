// SPDX-License-Identifier: AGPL-3.0-only
// Codex: $CODEX_HOME (default ~/.codex) config.toml for trusted projects and MCP servers, plus skills and prompts.
import path from "node:path";
import { REASONS, emptyBundle, isProjectFolder, mcpServer } from "./bundle.js";
import { cleanPath, isDir, isFile, readText } from "./files.js";
import { promptSkillsIn, skillsIn } from "./skills.js";
import { parseToml } from "./toml.js";

export function codexMcpServers(config) {
  const map = config?.mcp_servers && typeof config.mcp_servers === "object" ? config.mcp_servers : {};
  return Object.entries(map).map(([name, cfg]) => {
    if (!cfg || typeof cfg !== "object") return null;
    const env = cfg.env && typeof cfg.env === "object" ? Object.keys(cfg.env) : [];
    const passed = Array.isArray(cfg.env_vars) ? cfg.env_vars.map(String) : [];
    const bearer = typeof cfg.bearer_token_env_var === "string" ? [cfg.bearer_token_env_var] : [];
    const headers = cfg.http_headers && typeof cfg.http_headers === "object" ? Object.keys(cfg.http_headers) : [];
    return mcpServer({
      name,
      transport: typeof cfg.url === "string" ? "http" : "stdio",
      command: cfg.command, args: cfg.args, url: cfg.url,
      envNames: [...env, ...passed, ...bearer],
      secretNames: [...env, ...headers],
      enabled: cfg.enabled !== false,
    });
  }).filter(Boolean);
}

export async function detectCodex({ home, env = {} }) {
  const root = cleanPath(env.CODEX_HOME, home) || path.join(home, ".codex");
  if (!(await isDir(root))) return null;
  const bundle = emptyBundle("codex", "Codex", root);
  const text = await readText(path.join(root, "config.toml"));
  const config = text ? parseToml(text) : {};

  for (const rawPath of Object.keys(config.projects && typeof config.projects === "object" ? config.projects : {})) {
    const dir = cleanPath(rawPath, home);
    if (isProjectFolder(dir, home) && (await isDir(dir))) bundle.projects.push({ key: dir, name: path.basename(dir), path: dir, logo: null });
  }
  bundle.mcpServers = codexMcpServers(config);
  const skills = new Map();
  for (const skill of [...await skillsIn(path.join(root, "skills")), ...await skillsIn(path.join(home, ".agents", "skills")), ...await promptSkillsIn(path.join(root, "prompts"))]) {
    if (!skill.name.startsWith(".") && !skills.has(skill.key)) skills.set(skill.key, skill);
  }
  bundle.skills = [...skills.values()];

  if (await isFile(path.join(root, "AGENTS.md"))) bundle.notImported.push({ key: "AGENTS.md", label: "AGENTS.md", reason: REASONS.native });
  if (config.model) bundle.notImported.push({ key: "model", label: `model = ${String(config.model).slice(0, 60)}`, reason: REASONS.native });
  if (config.profiles && typeof config.profiles === "object") bundle.notImported.push({ key: "profiles", label: `[profiles] (${Object.keys(config.profiles).length})`, reason: REASONS.native });
  if (await isFile(path.join(root, "auth.json"))) bundle.reconnect.push({ key: "login", label: "Codex", reason: REASONS.signIn });
  for (const name of [...new Set(bundle.mcpServers.flatMap((server) => server.secretNames))]) bundle.reconnect.push({ key: `env:${name}`, label: name, reason: REASONS.secret });
  return bundle;
}
