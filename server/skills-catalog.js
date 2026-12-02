// SPDX-License-Identifier: AGPL-3.0-only
// Compétences (dossiers contenant un SKILL.md) que le moteur d'un agent peut utiliser, pour le menu « $ » du compositeur.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFrontmatter } from "../shared/skill-frontmatter.js";

export { parseFrontmatter };

const MAX_SKILLS = 200;
const CACHE_MS = 60_000;
const cache = new Map();

export function skillRoots({ assistant, cwd, claudeConfigDir, agentSkillsDir, home = os.homedir() }) {
  const project = (...parts) => (cwd ? [path.join(cwd, ...parts)] : []);
  const agent = agentSkillsDir ? [agentSkillsDir] : [];
  if (assistant === "claude" || assistant === "claude-design") return [...agent, ...(claudeConfigDir ? [path.join(claudeConfigDir, "skills")] : []), path.join(home, ".claude", "skills"), ...project(".claude", "skills")];
  if (assistant === "codex") return [...agent, path.join(home, ".codex", "skills"), path.join(home, ".agents", "skills"), ...project(".agents", "skills"), ...project(".codex", "skills")];
  if (assistant === "antigravity") return [...agent, path.join(home, ".gemini", "config", "skills"), path.join(home, ".gemini", "antigravity-cli", "builtin", "skills"), ...project(".agents", "skills")];
  return agent;
}

// Comment le moteur reconnaît une compétence citée dans un message.
export function skillToken(assistant, name) {
  if (assistant === "claude" || assistant === "claude-design") return `/${name}`;
  if (assistant === "codex") return `$${name}`;
  return `compétence « ${name} »`;
}

async function readRoot(root) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const handle = await fs.open(path.join(root, entry.name, "SKILL.md"), "r").catch(() => null);
    if (!handle) continue;
    try {
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const meta = parseFrontmatter(buffer.subarray(0, bytesRead).toString("utf8"));
      skills.push({ name: (meta.name || entry.name).slice(0, 80), description: String(meta.description || "").slice(0, 240) });
    } finally { await handle.close(); }
  }
  return skills;
}

export function clearSkillsCache() {
  cache.clear();
}

export async function listSkills(options) {
  const roots = skillRoots(options);
  const key = `${options.assistant}|${roots.join("|")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.skills;
  const seen = new Set();
  const skills = [];
  for (const root of roots) {
    for (const skill of await readRoot(root)) {
      if (seen.has(skill.name) || skills.length >= MAX_SKILLS) continue;
      seen.add(skill.name);
      const scope = options.agentSkillsDir && root === options.agentSkillsDir ? "agent" : options.cwd && root.startsWith(options.cwd) ? "project" : "user";
      skills.push({ ...skill, token: skillToken(options.assistant, skill.name), scope });
    }
  }
  skills.sort((a, b) => a.name.localeCompare(b.name));
  cache.set(key, { at: Date.now(), skills });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return skills;
}
