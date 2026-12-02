// SPDX-License-Identifier: AGPL-3.0-only
import { tr, LOCALE } from "./i18n.js";
// Outils purs du panneau Git: lecture des patchs, vue côte à côte, texte de revue, réglages.

const META = /^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary files|new file \(non suivi)/;

export function parsePatch(patch) {
  const rows = [];
  let oldNo = 0, newNo = 0, hunk = -1;
  const lines = String(patch || "").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    const head = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (head) { oldNo = Number(head[1]); newNo = Number(head[2]); hunk += 1; rows.push({ kind: "hunk", text: line, context: head[3].trim(), hunk }); continue; }
    if (hunk < 0 || META.test(line) || line.startsWith("\\")) continue;
    if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1), newNo: newNo++, hunk });
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1), oldNo: oldNo++, hunk });
    else rows.push({ kind: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++, hunk });
  }
  return rows;
}

// Côte à côte: suppressions et ajouts consécutifs appariés ligne à ligne.
export function splitRows(rows) {
  const out = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    if (row.kind === "hunk" || row.kind === "ctx") { out.push({ kind: row.kind, left: row, right: row }); index += 1; continue; }
    const dels = [], adds = [];
    while (index < rows.length && rows[index].kind === "del") dels.push(rows[index++]);
    while (index < rows.length && rows[index].kind === "add") adds.push(rows[index++]);
    for (let pair = 0; pair < Math.max(dels.length, adds.length); pair += 1) out.push({ kind: "change", left: dels[pair] || null, right: adds[pair] || null });
  }
  return out;
}

// Zone réellement modifiée entre deux lignes appariées (préfixe et suffixe communs retirés).
export function wordChange(before, after) {
  const a = String(before || ""), b = String(after || "");
  if (a === b) return null;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  // Changement presque total: le surlignage n'apporte rien.
  if ((endA - start) > a.length * 0.85 && (endB - start) > b.length * 0.85) return null;
  return { old: [start, endA], new: [start, endB] };
}

// Paires suppression/ajout dans un diff unifié, pour surligner les mots changés.
export function pairChanges(rows) {
  const pairs = new Map();
  let index = 0;
  while (index < rows.length) {
    if (rows[index].kind !== "del") { index += 1; continue; }
    const dels = [];
    while (index < rows.length && rows[index].kind === "del") dels.push(index++);
    const adds = [];
    while (index < rows.length && rows[index].kind === "add") adds.push(index++);
    for (let pair = 0; pair < Math.min(dels.length, adds.length); pair += 1) {
      const change = wordChange(rows[dels[pair]].text, rows[adds[pair]].text);
      if (change) { pairs.set(dels[pair], change.old); pairs.set(adds[pair], change.new); }
    }
  }
  return pairs;
}

export function fileKey(file) { return `${file.path}|${hashString(file.patch || "")}`; }

export function hashString(text) {
  let hash = 2166136261;
  const value = String(text || "");
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(36);
}

export const NOISE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|bun\.lockb?)$|(^|\/)(dist|build|out|vendor|node_modules|\.next)\/|\.(min\.js|min\.css|map|snap)$/;
export const isNoise = (file) => NOISE.test(file.path);

export function sortFiles(files) {
  return [...files].sort((a, b) => Number(isNoise(a)) - Number(isNoise(b)) || a.path.localeCompare(b.path));
}

// Arborescence repliable pour la liste des fichiers (dossiers à un seul enfant fusionnés).
export function fileTree(files) {
  const root = { name: "", path: "", dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const next = node.dirs.get(part) || { name: part, path: node.path ? `${node.path}/${part}` : part, dirs: new Map(), files: [] };
      node.dirs.set(part, next);
      node = next;
    }
    node.files.push(file);
  }
  const compact = (node, top) => {
    let current = node;
    let name = node.name;
    while (!top && current.dirs.size === 1 && !current.files.length) { current = [...current.dirs.values()][0]; name = `${name}/${current.name}`; }
    return { name, path: current.path, dirs: [...current.dirs.values()].map((dir) => compact(dir, false)).sort((a, b) => a.name.localeCompare(b.name)), files: current.files.sort((a, b) => a.path.localeCompare(b.path)) };
  };
  return compact(root, true);
}

// Commentaires de revue → texte du composeur, groupés par fichier.
export function reviewText(comments, { note = "", intro = "Relecture du diff :" } = {}) {
  const byFile = new Map();
  for (const comment of comments) byFile.set(comment.file, [...(byFile.get(comment.file) || []), comment]);
  const blocks = [...byFile.entries()].map(([file, list]) => list.sort((a, b) => a.start - b.start).map((comment) => {
    const where = `${file}:${comment.start}${comment.end > comment.start ? `-${comment.end}` : ""}${comment.side === "old" ? " (ancienne version)" : ""}${comment.ref ? ` @ ${comment.ref}` : ""}`;
    const code = String(comment.code || "").split("\n").filter((line) => line.trim()).slice(0, 6).map((line) => `  > ${line}`).join("\n");
    return `- \`${where}\` : ${comment.text.trim()}${code ? `\n${code}` : ""}`;
  }).join("\n"));
  return [intro, ...blocks, note.trim()].filter(Boolean).join("\n");
}

// Les transcripts citent des chemins absolus: ramenés à la racine du dépôt, null si hors du dépôt ou racine inconnue.
export function repoRelative(path, top) {
  if (!path) return null;
  const clean = String(path).replace(/\\/g, "/").replace(/^\.\//, "");
  if (!clean.startsWith("/") && !/^[A-Za-z]:\//.test(clean)) return clean;
  if (!top) return null;
  const root = String(top).replace(/\\/g, "/").replace(/\/+$/, "");
  const fold = (text) => (/^[A-Za-z]:/.test(root) ? text.toLowerCase() : text);
  return fold(clean).startsWith(`${fold(root)}/`) ? clean.slice(root.length + 1) : null;
}

export function relativeTime(value, now = Date.now(), { showSeconds = false } = {}) {
  const time = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return showSeconds ? tr("il y a {0} s", Math.max(1, seconds)) : tr("à l'instant");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return tr("il y a {0} min", minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tr("il y a {0} h", hours);
  const days = Math.round(hours / 24);
  if (days < 30) return tr("il y a {0} j", days);
  return new Date(time).toLocaleDateString(LOCALE);
}

export function exactDateTime(value) {
  const time = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  try {
    return new Date(time).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "medium" });
  } catch {
    return new Date(time).toLocaleString(LOCALE);
  }
}

export const DEFAULT_SETTINGS = { layout: "unified", hideWhitespace: false, collapsed: false, palette: "standard", wrap: false, autoOpen: true };
const SETTINGS_KEY = "noyau:git-panel-settings";

export function loadSettings(storage = globalThis.localStorage) {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(storage?.getItem(SETTINGS_KEY) || "{}") }; } catch { return { ...DEFAULT_SETTINGS }; }
}

export function saveSettings(value, storage = globalThis.localStorage) {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(value)); } catch { /* stockage plein ou bloqué */ }
}

// Fichiers marqués vus hors GitHub: la clé contient l'empreinte du patch, un fichier modifié redevient « à relire ».
export function viewedStore(scope, storage = globalThis.localStorage) {
  const key = `noyau:git-viewed:${scope}`;
  const read = () => { try { return new Set(JSON.parse(storage?.getItem(key) || "[]")); } catch { return new Set(); } };
  return {
    has: (file) => read().has(fileKey(file)),
    changed: (file) => !read().has(fileKey(file)) && [...read()].some((item) => item.startsWith(`${file.path}|`)),
    set(file, viewed) {
      const set = read();
      for (const item of [...set]) if (item.startsWith(`${file.path}|`)) set.delete(item);
      if (viewed) set.add(fileKey(file));
      try { storage?.setItem(key, JSON.stringify([...set].slice(-2000))); } catch { /* idem */ }
    },
  };
}

const LANGS = { js: "js", mjs: "js", cjs: "js", jsx: "js", ts: "js", tsx: "js", json: "json", css: "css", scss: "css", html: "html", vue: "html", svelte: "html", md: "md", py: "py", rb: "py", sh: "sh", bash: "sh", zsh: "sh", yml: "yml", yaml: "yml", toml: "yml", go: "c", rs: "c", java: "c", kt: "c", swift: "c", c: "c", h: "c", cpp: "c", cs: "c", php: "c", sql: "sql" };
export function languageFromPath(path) {
  const name = String(path || "").split("/").pop().toLowerCase();
  if (name === "dockerfile" || name === "makefile") return "sh";
  return LANGS[name.split(".").pop()] || "text";
}

const KEYWORDS = {
  js: "async await break case catch class const continue default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while yield null undefined true false interface type enum implements",
  py: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self end do then module require",
  c: "break case char const continue default do double else enum extern float for func go if import int let long match mut package pub return self static struct switch type typedef unsigned use var void while fn impl trait class public private protected new null nil true false",
  sh: "if then else elif fi for while do done case esac in function return export local echo exit",
  sql: "select from where insert into update delete create table alter drop join left right inner on group by order limit and or not null as values set index primary key",
  css: "", json: "true false null", yml: "true false null", md: "", html: "", text: "",
};
const keywordSets = Object.fromEntries(Object.entries(KEYWORDS).map(([lang, words]) => [lang, new Set(words.split(" ").filter(Boolean))]));

// Coloration volontairement légère: commentaires, chaînes, nombres, mots-clés. Pas d'état entre lignes.
export function tokenize(text, lang) {
  const line = String(text || "");
  if (!lang || lang === "text" || line.length > 2000) return [];
  const tokens = [];
  const comment = lang === "py" || lang === "sh" || lang === "yml" ? /#.*$/ : lang === "sql" ? /--.*$/ : lang === "html" || lang === "md" ? /<!--.*?(-->|$)/ : /\/\/.*$|\/\*.*?(\*\/|$)/;
  const pattern = new RegExp(`(${comment.source})|("(?:[^"\\\\]|\\\\.)*"?|'(?:[^'\\\\]|\\\\.)*'?|\`(?:[^\`\\\\]|\\\\.)*\`?)|(\\b\\d[\\d_.xXa-fA-F]*\\b)|([A-Za-z_$][\\w$-]*)`, "g");
  const words = keywordSets[lang] || new Set();
  for (const match of line.matchAll(pattern)) {
    const start = match.index, end = start + match[0].length;
    if (match[1]) { if (lang === "css" && /^\/\//.test(match[0])) continue; tokens.push([start, end, "cm"]); }
    else if (match[3]) tokens.push([start, end, "st"]);
    else if (match[4]) tokens.push([start, end, "nu"]);
    else if (match[5] && words.has(lang === "sql" ? match[5].toLowerCase() : match[5])) tokens.push([start, end, "kw"]);
    else if (match[5] && lang === "md" && start === 0 && /^#/.test(line)) tokens.push([0, line.length, "kw"]);
  }
  if (lang === "md" && /^#{1,6}\s/.test(line)) return [[0, line.length, "kw"]];
  if ((lang === "json" || lang === "yml") && /^\s*[\w"'.-]+\s*:/.test(line)) { const key = line.match(/^\s*([\w"'.-]+)\s*:/); const from = line.indexOf(key[1]); return [[from, from + key[1].length, "kw"], ...tokens.filter(([start]) => start >= from + key[1].length)]; }
  return tokens;
}

// Découpe une ligne en segments qui portent chacun ses classes (syntaxe, zone modifiée, résultat de recherche).
export function segmentLine(text, { tokens = [], change = null, query = "" } = {}) {
  const line = String(text || "");
  const ranges = tokens.map(([start, end, cls]) => [start, end, `tk-${cls}`]);
  if (change && change[1] > change[0]) ranges.push([change[0], change[1], "word"]);
  if (query) {
    const needle = query.toLowerCase(), hay = line.toLowerCase();
    for (let from = hay.indexOf(needle); from >= 0 && needle; from = hay.indexOf(needle, from + needle.length)) ranges.push([from, from + needle.length, "hit"]);
  }
  if (!ranges.length) return [{ text: line, cls: "" }];
  const cuts = new Set([0, line.length]);
  for (const [start, end] of ranges) { cuts.add(Math.max(0, Math.min(line.length, start))); cuts.add(Math.max(0, Math.min(line.length, end))); }
  const points = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index], end = points[index + 1];
    if (end <= start) continue;
    const cls = [...new Set(ranges.filter((range) => range[0] <= start && range[1] >= end).map((range) => range[2]))].join(" ");
    const previous = out[out.length - 1];
    if (previous && previous.cls === cls) previous.text += line.slice(start, end);
    else out.push({ text: line.slice(start, end), cls });
  }
  return out;
}

export const countHits = (text, query) => {
  if (!query) return 0;
  const needle = query.toLowerCase(), hay = String(text || "").toLowerCase();
  let count = 0;
  for (let from = hay.indexOf(needle); from >= 0; from = hay.indexOf(needle, from + needle.length)) count += 1;
  return count;
};

export const CHECK_LABEL = { passed: "Contrôles verts", failed: "Contrôles en échec", pending: "Contrôles en cours", none: "Aucun contrôle" };
export const REVIEW_LABEL = { APPROVED: "Approuvée", CHANGES_REQUESTED: "Changements demandés", REVIEW_REQUIRED: "Revue requise", COMMENTED: "Commentée" };
