// SPDX-License-Identifier: AGPL-3.0-only
// Read-only access to other tools' files: lenient JSON, text, SQLite opened read-only. Every reader swallows errors.
import fs from "node:fs/promises";
import path from "node:path";

export async function isDir(dir) {
  try { return (await fs.stat(dir)).isDirectory(); } catch { return false; }
}

export async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); } catch { return false; }
}

export async function readText(file, maxBytes = 4 * 1024 * 1024) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
}

// JSON with BOM, // and /* */ comments and trailing commas, as several tools write it.
export function parseLenientJson(text) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "");
  const string = /"(?:[^"\\]|\\.)*"/.source;
  const noComments = raw.replace(new RegExp(`(${string})|//[^\\r\\n]*|/\\*[\\s\\S]*?\\*/`, "g"), (match, literal) => literal || " ");
  const noTrailing = noComments.replace(new RegExp(`(${string})|,(\\s*[}\\]])`, "g"), (match, literal, closer) => literal || closer);
  return JSON.parse(noTrailing);
}

export async function readJson(file) {
  const text = await readText(file);
  if (text === null) return null;
  try { return parseLenientJson(text); } catch { return null; }
}

export function parseJsonColumn(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

// The other tool may be running: open read-only, never create, never migrate.
export async function withSqlite(file, work) {
  if (!(await isFile(file))) return null;
  const { DatabaseSync } = await import("node:sqlite");
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return await work({
      tables: () => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)),
      columns: (table) => new Set(db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all().map((row) => row.name)),
      all: (sql, ...params) => db.prepare(sql).all(...params),
    });
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
  }
}

export async function listEntries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

export const expandHome = (value, home) => String(value || "").trim().replace(/^~(?=$|[\\/])/, home);

export function cleanPath(value, home) {
  const text = expandHome(value, home);
  if (!text || !path.isAbsolute(text)) return "";
  const resolved = path.resolve(text);
  return resolved === path.parse(resolved).root ? "" : resolved;
}

// SKILL.md front matter: only name and description are needed for the preview.
export function frontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ""));
  const out = {};
  if (!match) return out;
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (pair) out[pair[1]] = pair[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}
