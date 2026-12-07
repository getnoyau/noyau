// SPDX-License-Identifier: AGPL-3.0-only
// Claude Code: ~/.claude.json (projects and their MCP servers), ~/.claude/settings.json and ~/.claude/skills.
import path from "node:path";
import { REASONS, emptyBundle, isProjectFolder, mcpServer } from "./bundle.js";
import { cleanPath, isDir, isFile, readJson } from "./files.js";
import { skillsIn } from "./skills.js";

function serversOf(map, projectPaths = []) {
  if (!map || typeof map !== "object") return [];
  return Object.entries(map).map(([name, cfg]) => {
    if (!cfg || typeof cfg !== "object") return null;
    const http = cfg.type === "http" || cfg.type === "sse" || (typeof cfg.url === "string" && !cfg.command);
    const env = cfg.env && typeof cfg.env === "object" ? Object.keys(cfg.env) : [];
    const headers = cfg.headers && typeof cfg.headers === "object" ? Object.keys(cfg.headers) : [];
    return mcpServer({ name, transport: http ? "http" : "stdio", command: cfg.command, args: cfg.args, url: cfg.url, oauth: Boolean(cfg.oauth), envNames: env, secretNames: [...env, ...headers], projectPaths });
  }).filter(Boolean);
}

export async function detectClaudeCode({ home, env = {} }) {
  const configDir = cleanPath(env.CLAUDE_CONFIG_DIR, home) || path.join(home, ".claude");
  const stateFile = env.CLAUDE_CONFIG_DIR ? path.join(configDir, ".claude.json") : path.join(home, ".claude.json");
  const state = await readJson(stateFile);
  if (!state && !(await isDir(configDir))) return null;
  const bundle = emptyBundle("claude-code", "Claude Code", configDir);

  const projects = state?.projects && typeof state.projects === "object" ? state.projects : {};
  const servers = new Map(serversOf(state?.mcpServers).map((server) => [server.key, server]));
  for (const [rawPath, cfg] of Object.entries(projects)) {
    const dir = cleanPath(rawPath, home);
    if (!isProjectFolder(dir, home) || !(await isDir(dir))) continue;
    bundle.projects.push({ key: dir, name: path.basename(dir), path: dir, logo: null });
    for (const server of serversOf(cfg?.mcpServers, [dir])) {
      const known = servers.get(server.key);
      if (!known) servers.set(server.key, server);
      else if (known.projectPaths.length) known.projectPaths.push(dir);
    }
  }
  bundle.mcpServers = [...servers.values()];
  bundle.skills = await skillsIn(path.join(configDir, "skills"));

  const native = [];
  if (await isFile(path.join(configDir, "CLAUDE.md"))) native.push("CLAUDE.md");
  if (await isDir(path.join(configDir, "agents"))) native.push("agents/");
  if (await isDir(path.join(configDir, "commands"))) native.push("commands/");
  if (await isFile(path.join(configDir, "settings.json"))) native.push("settings.json");
  for (const file of native) bundle.notImported.push({ key: file, label: file, reason: REASONS.native });
  if (await isFile(path.join(configDir, ".credentials.json")) || state?.oauthAccount) bundle.reconnect.push({ key: "login", label: "Claude", reason: REASONS.signIn });
  const secretNames = [...new Set(bundle.mcpServers.flatMap((server) => server.secretNames))];
  for (const name of secretNames) bundle.reconnect.push({ key: `env:${name}`, label: name, reason: REASONS.secret });
  return bundle;
}
