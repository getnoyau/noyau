// SPDX-License-Identifier: AGPL-3.0-only
// Loaded on demand: highlight.js weighs nothing until a code block is shown.
const LANGS = {
  bash: () => import("highlight.js/lib/languages/bash"), css: () => import("highlight.js/lib/languages/css"),
  diff: () => import("highlight.js/lib/languages/diff"), go: () => import("highlight.js/lib/languages/go"),
  java: () => import("highlight.js/lib/languages/java"), javascript: () => import("highlight.js/lib/languages/javascript"),
  json: () => import("highlight.js/lib/languages/json"), kotlin: () => import("highlight.js/lib/languages/kotlin"),
  markdown: () => import("highlight.js/lib/languages/markdown"), php: () => import("highlight.js/lib/languages/php"),
  python: () => import("highlight.js/lib/languages/python"), ruby: () => import("highlight.js/lib/languages/ruby"),
  rust: () => import("highlight.js/lib/languages/rust"), sql: () => import("highlight.js/lib/languages/sql"),
  swift: () => import("highlight.js/lib/languages/swift"), typescript: () => import("highlight.js/lib/languages/typescript"),
  xml: () => import("highlight.js/lib/languages/xml"), yaml: () => import("highlight.js/lib/languages/yaml"),
  c: () => import("highlight.js/lib/languages/c"), cpp: () => import("highlight.js/lib/languages/cpp"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"), ini: () => import("highlight.js/lib/languages/ini"),
};
const ALIASES = {
  sh: "bash", shell: "bash", zsh: "bash", console: "bash", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  ts: "typescript", tsx: "typescript", py: "python", rb: "ruby", rs: "rust", yml: "yaml", html: "xml", svg: "xml", vue: "xml",
  md: "markdown", patch: "diff", toml: "ini", docker: "dockerfile", "c++": "cpp", h: "c", kt: "kotlin", golang: "go", jsonc: "json", scss: "css",
};
const LABELS = { bash: "Shell", javascript: "JavaScript", typescript: "TypeScript", python: "Python", json: "JSON", xml: "HTML", css: "CSS", yaml: "YAML", sql: "SQL", diff: "Diff", markdown: "Markdown", rust: "Rust", go: "Go", cpp: "C++", dockerfile: "Dockerfile", ini: "TOML / INI" };
const MAX_CHARS = 60_000;

export function codeLanguage(raw) {
  const key = String(raw || "").toLowerCase().split(/[:{]/)[0];
  const lang = ALIASES[key] || key;
  return LANGS[lang] ? lang : "";
}
export const languageLabel = (lang, raw) => LABELS[lang] || (lang ? lang[0].toUpperCase() + lang.slice(1) : raw || "");
// "```js:src/app.js" or "```js title="app.js"": file name to show in the header.
export function codeTitle(meta) {
  const text = String(meta || "");
  return /title=["']([^"']{1,160})["']/.exec(text)?.[1] || /^[^:\s]+:(\S{1,160})$/.exec(text)?.[1] || "";
}

let core = null;
const loaded = new Map();
async function hljs() {
  core ||= import("highlight.js/lib/core").then((mod) => mod.default, (error) => { core = null; throw error; });
  return core;
}
export async function highlightCode(code, lang) {
  if (!lang || !LANGS[lang] || code.length > MAX_CHARS) return null;
  const engine = await hljs();
  if (!loaded.has(lang)) loaded.set(lang, LANGS[lang]().then((mod) => engine.registerLanguage(lang, mod.default), (error) => { loaded.delete(lang); throw error; }));
  await loaded.get(lang);
  return engine.highlight(code, { language: lang, ignoreIllegals: true }).value;
}
