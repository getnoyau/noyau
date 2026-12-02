// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
// Pied de menu des CLI: sans lui, une liste numérotée dans une réponse n'est pas une question.
const FOOTER = /enter to (select|confirm)|esc to (cancel|close)|[↑↓]+ to choose/i;
// Claude Code dialogs with hidden indexes (autocompact announcement): options are bare lines, the cursor "❯" marks one.
const BARE_OPTION = /^(\s*(?:│\s*)?)(❯\s+|\s+)(\S.*?)\s*(?:│\s*)?$/;
const OPTION = /^\s*(?:│\s*)?([❯›>]\s*)?(\d{1,2})[.)]\s+(.*\S)\s*$/;
const SEPARATOR = /^[\s─━═-]+$/;
const TABS = /[☐☒☑✔✓].*→\s*$/;
const SINGLE_TAB = /^\s*[☐☒☑✔✓]\s+\S/;
const CHECK = /^(?:\[([ xX✔✓])\]|([☐☒☑]))\s+/;
const FREE_TEXT = /^(type something|type here|other|autre|saisir)\b/i;
const RULE = /^[\s╌┄─━═-]+$/;
const LIMIT_MENU = /usage limit reached|you(?:'|’)ve hit your (?:usage |session |weekly )?limit|limit resets (?:at|in)|stop and wait for limit to reset|switch to usage credits/i;
const FINGERPRINT_QUESTION_CHARS = 200;
// Le terminal change de largeur dès qu'un appareil s'y attache: ni les retours à la ligne ni les filets ne doivent compter.
const compact = (text) => String(text).replace(/[\s╌┄─━═]+/g, "");

const stripBox = (line) => line.replace(/^\s*│\s?/, "").replace(/\s*│\s*$/, "").replace(/^\s*╭[─━\s]*/, "").replace(/[─━\s]*╮\s*$/, "").trim();

function readTabs(line) {
  const parts = line.replace(/[←→]/g, "").split(/([☐☒☑✔✓])/).slice(1);
  const steps = [];
  for (let index = 0; index < parts.length - 1; index += 2) steps.push({ label: parts[index + 1].trim(), done: parts[index] !== "☐" });
  return steps;
}

function readQuestion(lines, optionLine) {
  const collected = [];
  let steps = [];
  for (let index = optionLine - 1; index >= Math.max(0, optionLine - 14); index -= 1) {
    if (TABS.test(lines[index]) || SINGLE_TAB.test(lines[index])) { steps = readTabs(lines[index]); break; }
    if (SEPARATOR.test(lines[index]) && lines[index].trim()) break;
    const line = stripBox(lines[index]);
    if (!RULE.test(line)) collected.unshift(line);
  }
  return { question: collected.join(" ").replace(/\s+/g, " ").trim(), steps };
}

function bareOptions(lines, start, footer) {
  const cursor = lines.findLastIndex((line, index) => index >= start && index < footer && /^\s*(?:│\s*)?❯\s+\S/.test(line));
  if (cursor < 0) return { options: [], firstLine: -1 };
  const column = (line) => { const match = line.match(BARE_OPTION); return match ? match[1].length + match[2].length : -1; };
  const target = column(lines[cursor]);
  let first = cursor;
  let last = cursor;
  while (first - 1 >= start && column(lines[first - 1]) === target) first -= 1;
  while (last + 1 < footer && column(lines[last + 1]) === target) last += 1;
  const options = lines.slice(first, last + 1).map((line, offset) => {
    const match = line.match(BARE_OPTION);
    return { index: offset + 1, label: match[3], description: "", selected: match[2].startsWith("❯"), checked: null, freeText: false };
  });
  return { options, firstLine: first };
}

export function parsePanePrompt(screen) {
  const lines = String(screen || "").replace(ANSI, "").replace(/\r/g, "").split("\n").map((line) => line.trimEnd());
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const footer = lines.findLastIndex((line, index) => index >= lines.length - 4 && FOOTER.test(line));
  if (footer < 0) return null;
  const start = Math.max(0, footer - 45);
  let options = [];
  let firstLine = -1;
  for (let index = start; index < footer; index += 1) {
    const line = lines[index];
    const match = line.match(OPTION);
    const number = match ? Number(match[2]) : 0;
    if (match && number === 1) { options = []; firstLine = index; }
    if (match && number === options.length + 1) {
      const check = match[3].match(CHECK);
      const label = check ? match[3].slice(check[0].length).trim() : match[3];
      options.push({ index: number, label, description: "", selected: Boolean(match[1]), checked: check ? !/^(\[ \]|☐)/.test(check[0]) : null, freeText: FREE_TEXT.test(label) });
      continue;
    }
    if (!options.length || !line.trim() || SEPARATOR.test(line)) continue;
    if (/^\s{2,}/.test(line)) {
      const last = options[options.length - 1];
      last.description = `${last.description} ${line.trim()}`.trim();
    } else if (!stripBox(line).startsWith("Tab") && footer - index > 2) {
      options = [];
      firstLine = -1;
    }
  }
  if (options.length < 2 || options.filter((option) => option.selected).length !== 1) ({ options, firstLine } = bareOptions(lines, start, footer));
  if (options.length < 2 || options.filter((option) => option.selected).length !== 1) return null;
  const { question, steps } = readQuestion(lines, firstLine);
  // Menu de limite de quota (Claude) : ce n'est pas une question de l'agent, il ne doit ni bloquer la bascule ni s'afficher comme question.
  if (LIMIT_MENU.test(question) || options.some((option) => LIMIT_MENU.test(option.label))) return null;
  const fingerprint = crypto.createHash("sha1").update(JSON.stringify([compact(question).slice(-FINGERPRINT_QUESTION_CHARS), options.map((option) => compact(`${option.label}${option.description}`))])).digest("hex").slice(0, 16);
  return { question, steps, options, multi: options.some((option) => option.checked !== null), fingerprint };
}

// Flèches plutôt que chiffres: seul moyen commun à Claude et Codex, y compris pour viser le champ libre.
export function answerKeys(prompt, index, text = "") {
  const target = prompt.options.find((option) => option.index === index);
  if (!target) return null;
  const from = prompt.options.find((option) => option.selected).index;
  const keys = Array.from({ length: Math.abs(index - from) }, () => ({ key: index > from ? "Down" : "Up" }));
  const clean = String(text || "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 4000);
  if (target.freeText) {
    if (!clean) return null;
    keys.push({ literal: clean });
  }
  keys.push({ key: "Enter" });
  return keys;
}
