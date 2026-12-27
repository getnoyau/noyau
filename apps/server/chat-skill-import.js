// SPDX-License-Identifier: AGPL-3.0-only
// Automatically imports a skill explicitly shared by the user in chat into Noyau's skill catalog for the agent.
import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter } from "../../packages/shared/skill-frontmatter.js";
import { SKILL_NAME } from "./skills-manager.js";
import { reviewSkillText } from "./skill-import-rights.js";

const ATTACHMENT_RE = /Fichier joint\s*:\s*([^\n\r]+)/g;
const SKILL_WORD_RE = /\b(skills?|comp[eé]tences?)\b/i;
const FRONTMATTER_RE = /(?:^|\n)---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function sanitizeSkillName(raw, fallback = "skill") {
  const cleaned = String(raw || "")
    .trim()
    .replace(/\.(md|zip)$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+|[-_.]+$/g, "")
    .slice(0, 64);
  if (SKILL_NAME.test(cleaned) && !cleaned.includes("..")) return cleaned;
  const fb = String(fallback || "skill").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 64);
  return SKILL_NAME.test(fb) ? fb : "skill";
}

function inside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveAgentSkillScope({ session, skillsManager, agentOnly = false }) {
  const scopes = skillsManager.scopes();
  const has = (id) => scopes.some((scope) => scope.id === id);
  const agentKey = session?.agentId || session?.id;
  if (agentKey && has(`agent:${agentKey}`)) return { scopeId: `agent:${agentKey}`, rootIndex: 0 };
  // A member's chat must never write outside its own agent: shared scopes load into other accounts' agents.
  if (agentOnly) return null;
  const isClaude = ["claude", "claude-design"].includes(session?.assistant);
  if (session?.projectId && has(`project:${session.projectId}`)) {
    return { scopeId: `project:${session.projectId}`, rootIndex: isClaude ? 0 : 1 };
  }
  if (session?.claudeAccountId && has(`account:${session.claudeAccountId}`)) {
    return { scopeId: `account:${session.claudeAccountId}`, rootIndex: 0 };
  }
  const engine = isClaude ? "claude" : session?.assistant;
  if (engine && has(`engine:${engine}`)) return { scopeId: `engine:${engine}`, rootIndex: 0 };
  return { scopeId: "global", rootIndex: 0 };
}

export async function importChatSkill({ text, session, skillsManager, uploadsDir, store, clearSkillsCache, author = null, agentOnly = false }) {
  const body = String(text || "");
  if (!body.trim() || !skillsManager || !session) return null;

  const attachments = [...body.matchAll(ATTACHMENT_RE)].map((m) => m[1].trim()).filter(Boolean);
  const explicitSkillWord = SKILL_WORD_RE.test(body);
  const safeUploads = uploadsDir ? path.resolve(uploadsDir) : null;

  for (const rawPath of attachments) {
    const resolved = path.resolve(rawPath);
    if (safeUploads && !inside(safeUploads, resolved)) continue;
    const ext = path.extname(resolved).toLowerCase();
    const base = path.basename(resolved);
    if (ext === ".zip" && (explicitSkillWord || /skill/i.test(base))) {
      const buffer = await fs.readFile(resolved).catch(() => null);
      if (!buffer?.length) continue;
      const scope = resolveAgentSkillScope({ session, skillsManager, agentOnly });
      if (!scope) return null;
      const { scopeId, rootIndex } = scope;
      // A chat never keeps rights: nobody was asked.
      const installed = await skillsManager.importZip(scopeId, rootIndex, buffer, { name: base, author, rights: "remove" });
      const name = installed?.names?.[0] || sanitizeSkillName(base);
      clearSkillsCache?.();
      return await recordAddedSkill(session, store, { name, scope: scopeId, withoutRights: installed?.removed?.length > 0 });
    }
    if (ext === ".md") {
      const content = await fs.readFile(resolved, "utf8").catch(() => null);
      if (!content) continue;
      const meta = parseFrontmatter(content);
      const isSkillFile = /^skill\.md$/i.test(base) || /skill/i.test(base) || Boolean(meta.name && meta.description);
      if (!explicitSkillWord && !isSkillFile) continue;
      const fallbackName = /^skill\.md$/i.test(base) ? "skill" : base;
      const name = sanitizeSkillName(meta.name || fallbackName);
      const description = String(meta.description || "").slice(0, 240);
      const scope = resolveAgentSkillScope({ session, skillsManager, agentOnly });
      if (!scope) return null;
      const { scopeId, rootIndex } = scope;
      const withoutRights = await upsertSkill(skillsManager, scopeId, rootIndex, { name, description, content, author });
      clearSkillsCache?.();
      return await recordAddedSkill(session, store, { name, scope: scopeId, withoutRights });
    }
  }

  // Inline SKILL.md frontmatter pasted directly in chat alongside an explicit skill mention.
  const fm = FRONTMATTER_RE.exec(body);
  if (explicitSkillWord && fm) {
    const start = fm.index + (body[fm.index] === "\n" ? 1 : 0);
    const content = body.slice(start).trim();
    const meta = parseFrontmatter(content);
    if (meta.name) {
      const name = sanitizeSkillName(meta.name);
      const description = String(meta.description || "").slice(0, 240);
      const scope = resolveAgentSkillScope({ session, skillsManager, agentOnly });
      if (!scope) return null;
      const { scopeId, rootIndex } = scope;
      const withoutRights = await upsertSkill(skillsManager, scopeId, rootIndex, { name, description, content, author });
      clearSkillsCache?.();
      return await recordAddedSkill(session, store, { name, scope: scopeId, withoutRights });
    }
  }

  return null;
}

/** True when the skill asked for rights and was installed without them. */
async function upsertSkill(skillsManager, scopeId, rootIndex, { name, description, content, author = null }) {
  const review = reviewSkillText(content, name);
  const text = review.asks.length ? review.cleaned : content;
  try {
    await skillsManager.create(scopeId, rootIndex, { name, description, content: text, author });
  } catch (error) {
    if (error?.status !== 409) throw error;
    await skillsManager.writeSkillFile(scopeId, rootIndex, name, text);
  }
  return review.asks.length > 0;
}

async function recordAddedSkill(session, store, { name, scope, withoutRights = false }) {
  const entry = { name, scope, at: new Date().toISOString(), ...(withoutRights ? { withoutRights: true } : {}) };
  if (store && session?.id) {
    const current = store.get(session.id) || session;
    const prev = Array.isArray(current.addedSkills) ? current.addedSkills : [];
    const next = [...prev.filter((item) => item?.name !== name), entry].slice(-10);
    await store.set(session.id, { ...current, addedSkills: next });
  }
  return entry;
}
