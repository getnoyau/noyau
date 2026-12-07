// SPDX-License-Identifier: AGPL-3.0-only
// Skills found in another tool: folders holding a SKILL.md, or single Markdown prompt files.
import path from "node:path";
import { frontMatter, listEntries, readText } from "./files.js";

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export async function skillsIn(root, { max = 200 } = {}) {
  const out = [];
  for (const entry of await listEntries(root)) {
    if (out.length >= max) break;
    if (!(entry.isDirectory() || entry.isSymbolicLink()) || !SKILL_NAME.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    const text = await readText(path.join(dir, "SKILL.md"), 256 * 1024);
    if (text === null) continue;
    const meta = frontMatter(text);
    out.push({ key: entry.name, name: entry.name, description: String(meta.description || "").slice(0, 300), dir });
  }
  return out;
}

// Markdown prompt files (e.g. ~/.codex/prompts/review.md) become one-file skills.
export async function promptSkillsIn(root, { max = 100 } = {}) {
  const out = [];
  for (const entry of await listEntries(root)) {
    if (out.length >= max) break;
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const name = entry.name.slice(0, -3);
    if (!SKILL_NAME.test(name)) continue;
    const body = await readText(path.join(root, entry.name), 256 * 1024);
    if (!body?.trim()) continue;
    const meta = frontMatter(body);
    out.push({ key: name, name, description: String(meta.description || "").slice(0, 300), content: body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim() });
  }
  return out;
}
