// @ts-check
// A skill can grant rights by itself. In Claude Code, `allowed-tools` pre-approves tools and `hooks` runs commands from
// the front matter, and !`command` in the text runs before the model reads it, without ever asking. So the front matter
// of an imported skill is rebuilt from the keys below only, and the command marks are removed.
// Front matter keys: https://code.claude.com/docs/en/skills (Claude), name and description (Codex, Antigravity).

const HARMLESS = new Set([
  "name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation", "disable-slash-command",
  "user-invocable", "disallowed-tools", "paths", "license", "compatibility",
]);
const FENCE = /^---[ \t]*$/;
const CLOSE = /^(?:---|\.\.\.)[ \t]*$/;
const KEY = /^(?:"([^"\\]*)"|'([^'\\]*)'|([A-Za-z_][\w-]*))[ \t]*:(?:[ \t]+(.*))?$/;

const unreadable = () => Object.assign(new Error("Its front matter cannot be read safely."), { statusCode: 400, code: "system-skill" });

/** One block of front matter as [{ key, head, rest }]. Anything that is not a plain mapping is refused. */
function entries(lines) {
  const out = [];
  for (const line of lines) {
    const open = out[out.length - 1];
    const belongs = open && (/^[ \t]/.test(line) || !line.trim() || (!open.head && /^-(?:[ \t]|$)/.test(line)));
    if (belongs) { open.rest.push(line); continue; }
    if (!line.trim() || line.startsWith("#")) continue;
    const match = KEY.exec(line);
    if (!match) throw unreadable();
    out.push({ key: match[1] ?? match[2] ?? match[3], head: (match[4] || "").trim().replace(/^#.*$/, ""), rest: [] });
  }
  return out;
}

function scalar(source) {
  if (source.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(source)) throw unreadable();
    try { return { value: JSON.parse(source), quoted: true }; } catch { throw unreadable(); }
  }
  if (source.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(source)) throw unreadable();
    return { value: source.slice(1, -1).replaceAll("''", "'"), quoted: true };
  }
  if (/^[&*!{[|>%@`]/.test(source)) throw unreadable();
  return { value: source, quoted: false };
}

// Written back as it was when every YAML reader takes it as the same text, quoted otherwise.
const written = ({ value, quoted }) => (!quoted && /^[\p{L}\p{N}(]/u.test(value) && !/: | #|:$|\t/.test(value) ? value : JSON.stringify(value));

function rewrite({ head, rest }) {
  if (/^[|>][+-]?$/.test(head)) {
    const indents = rest.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length);
    const body = rest.map((line) => line.slice(Math.min(...indents, line.length))).join("\n").trim();
    return ` ${JSON.stringify(head.startsWith(">") ? body.replace(/(?<!\n)\n(?!\n)/g, " ") : body)}`;
  }
  const more = rest.map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!head && more.length && more.every((line) => line.startsWith("- "))) return more.map((line) => `\n  - ${written(scalar(line.slice(2).trim()))}`).join("");
  const joined = [head, ...more].join(" ").trim();
  if (joined.startsWith("[")) {
    if (!joined.endsWith("]")) throw unreadable();
    const items = joined.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,"']+/g) || [];
    return ` [${items.map((item) => item.trim()).filter(Boolean).map((item) => JSON.stringify(scalar(item).value)).join(", ")}]`;
  }
  if (!joined) return "";
  const single = scalar(joined);
  if (!single.quoted) single.value = single.value.replace(/[ \t]+#.*$/, "");
  return ` ${written(single)}`;
}

/** The lines of a front matter block starting at `lines[0]`, and where the text after it starts. */
function block(lines) {
  if (!FENCE.test(lines[0])) throw unreadable();
  const end = lines.findIndex((line, index) => index > 0 && CLOSE.test(line));
  if (end < 0) throw unreadable();
  return { inner: lines.slice(1, end), after: end + 1 };
}

const skipBlank = (lines) => { let at = 0; while (at < lines.length && !lines[at].trim()) at += 1; return lines.slice(at); };

/**
 * The text of a skill as it will be written here, and what was taken out of it. Throws when it cannot be read safely.
 * Giving it its own result changes nothing, so a second import compares equal.
 * @param {string} content @param {string} name the skill's folder
 */
export function safeSkillText(content, name) {
  const removed = new Set();
  // The dropped keys of the front matter Claude reads, with what they held, for whoever has to decide.
  const dropped = [];
  const source = String(content).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let lines = source.split("\n");
  let front = "";
  const start = skipBlank(lines);
  if (start[0]?.trim().startsWith("---")) {
    const first = block(start);
    // Line breaks that only some readers honour could hide a key.
    if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\uFEFF]/.test(first.inner.join("\n"))) throw unreadable();
    const kept = new Map();
    for (const entry of entries(first.inner)) {
      if (!HARMLESS.has(entry.key)) {
        removed.add(entry.key);
        dropped.push({ key: entry.key, value: [entry.head, ...entry.rest.map((line) => line.trimEnd())].filter(Boolean).join("\n").trim() });
        continue;
      }
      if (kept.has(entry.key)) throw unreadable();
      // The folder names the skill, so a file cannot take the name of another command.
      kept.set(entry.key, entry.key === "name" ? ` ${name}` : rewrite(entry));
    }
    lines = start.slice(first.after);
    // Another block right behind the first one: some readers would take it too.
    for (let next = skipBlank(lines); next[0] && FENCE.test(next[0]); next = skipBlank(lines)) {
      const end = next.findIndex((line, index) => index > 0 && CLOSE.test(line));
      const inner = end < 0 ? [] : next.slice(1, end);
      const keys = inner.map((line) => KEY.exec(line.trim())).filter(Boolean);
      if (!keys.length) break;
      for (const match of keys) removed.add(match[1] ?? match[2] ?? match[3]);
      lines = next.slice(end + 1);
    }
    if (!kept.size) kept.set("name", ` ${name}`);
    front = `---\n${[...kept].map(([key, value]) => `${key}:${value}`).join("\n")}\n---\n`;
  }
  const body = lines.join("\n");
  const commands = [
    ...[...body.matchAll(/(?:`{3,}|~{3,})[ \t]*!+[^\n]*\n([\s\S]*?)(?:`{3,}|~{3,}|$)/g)].map((match) => match[1].trim()),
    ...[...body.matchAll(/(?:^|\s)!+`([^`\n]*)`/g)].map((match) => match[1].trim()),
  ].filter(Boolean);
  const safe = body.replace(/(`{3,}|~{3,})[ \t]*!+/g, "$1").replace(/(^|\s)!+(?=`)/g, "$1");
  if (safe !== body) removed.add("!`command`");
  return { text: front + safe, removed: [...removed], dropped, commands };
}

// Codex reads MCP servers to install from this file.
const GRANTING_FILE = /^agents\/openai\.ya?ml$/;

/** A skill of an imported file made safe: { name, content, files, removed }. */
export function safeSkill(skill) {
  const { text, removed } = safeSkillText(skill.content, skill.name);
  const files = skill.files.filter((file) => !GRANTING_FILE.test(fold(file.path)));
  if (files.length !== skill.files.length) removed.push("agents/openai.yaml");
  return { name: skill.name, content: text, files, removed };
}

/** How a case-blind disk (macOS, Windows) sees a path: "ſKILL.md" and "SKILL.md" are one file there. */
export const fold = (value) => String(value).normalize("NFKC").toUpperCase().toLowerCase();

/** A path a skill may not carry: hidden (.claude/, .mcp.json…), a second SKILL.md, or a name Windows rewrites. */
export const refusedPath = (relative) => relative.split("/").some((part) => {
  const seen = fold(part);
  return seen.startsWith(".") || seen === "skill.md" || /[. ]$|:/.test(seen);
});
