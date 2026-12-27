// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What an imported skill asks for by itself, so that a person sees it before it is installed. One reader for every
// way in (zip, folder, tool import, chat): the one the system import uses (systems/skill-safety.js).
import { fold, safeSkillText } from "./systems/skill-safety.js";
import { parseFrontmatter, splitFrontmatter } from "../../packages/shared/skill-frontmatter.js";

// Front matter keys that give rights. Other unknown keys (version, tags…) are common and give none.
const RIGHTS = { "allowed-tools": "tools", hooks: "hooks", agent: "agent" };
const JUNK = /(^|\/)(\.ds_store$|__macosx(\/|$))/;
const short = (value) => (value.length > 600 ? `${value.slice(0, 600)}…` : value);

/** A SKILL.md: what it asks for, whether it can be read, and the text without any of it. */
export function reviewSkillText(content, name) {
  try {
    const made = safeSkillText(content, name);
    const asks = made.dropped.flatMap(({ key, value }) => {
      const kind = RIGHTS[fold(key).replaceAll("_", "-")];
      return kind ? [{ kind, detail: short(value) }] : [];
    });
    if (made.commands.length) asks.push({ kind: "commands", detail: short(made.commands.join("\n")) });
    return { asks, readable: true, cleaned: asks.length ? made.text : content };
  } catch (error) {
    if (error.code !== "system-skill") throw error;
    // No front matter of the source survives: a new one with the name and the description, then its text.
    const { head, body } = splitFrontmatter(String(content).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
    const description = String(parseFrontmatter(content).description || "").slice(0, 400);
    const made = safeSkillText(`---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n${head === null ? "\n" : ""}${body}`, name);
    return { asks: [{ kind: "unreadable", detail: "" }, ...(made.commands.length ? [{ kind: "commands", detail: short(made.commands.join("\n")) }] : [])], readable: false, cleaned: made.text };
  }
}

/**
 * A whole skill. `files` are [{ path, data }] with SKILL.md among them.
 * `hidden`: left out whatever the answer. `changes`: what "without these rights" writes (null: the file goes).
 * @param {string} name @param {{ path: string, data: Buffer }[]} files
 */
export function reviewSkill(name, files) {
  const asks = [], hidden = [], junk = [], changes = new Map();
  let readable = true;
  for (const file of files) {
    const seen = fold(file.path);
    if (JUNK.test(seen)) { junk.push(file.path); continue; }
    const parts = seen.split("/");
    if (parts.some((part) => part.startsWith("."))) { hidden.push(file.path); continue; }
    if (parts.at(-1) === "skill.md") {
      const found = reviewSkillText(file.data.toString("utf8"), parts.length > 1 ? file.path.split("/").at(-2) : name);
      readable &&= found.readable;
      if (!found.asks.length) continue;
      asks.push(...found.asks.map((ask) => (parts.length > 1 ? { ...ask, file: file.path } : ask)));
      changes.set(file.path, Buffer.from(found.cleaned));
    } else if (/(^|\/)agents\/openai\.ya?ml$/.test(seen)) {
      // Codex installs the MCP servers this file depends on. Icons and display names ask for nothing.
      const text = file.data.toString("utf8");
      if (!/dependencies|mcp|\\/i.test(text)) continue;
      asks.push({ kind: "mcp", detail: short(text.trim()), file: file.path });
      changes.set(file.path, null);
    }
  }
  return { name, asks, readable, hidden, junk, changes };
}

/** The 409 every way in answers until a person has chosen. */
export function skillRightsQuestion(reviews) {
  return {
    code: "skill-rights",
    skills: reviews.filter((review) => review.asks.length).map(({ name, asks, readable, hidden }) => ({ name, asks, readable, hidden })),
  };
}
