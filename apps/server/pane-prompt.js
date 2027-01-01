// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import { describePrompt } from "../../packages/shared/approval-card.js";

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
// CLI menu footer: without it, a numbered list in a reply is not a question.
// "enter continue · esc back": Codex's folder trust question.
const FOOTER = /enter to (select|confirm)|^\s*enter continue · esc back|esc to (cancel|close)|[↑↓]+ to choose|enter select · esc skip/i;
// Antigravity's in-menu key hint ("↑/↓ Navigate · enter Select · esc Skip"): chrome, not an option's description.
const KEY_HINT = /^\s*[↑↓]\/[↑↓]\s+navigate\b/i;
// Claude Code dialogs with hidden indexes (autocompact announcement): options are bare lines, the cursor "❯" marks one.
const BARE_OPTION = /^(\s*(?:│\s*)?)(❯\s+|\s+)(\S.*?)\s*(?:│\s*)?$/;
const OPTION = /^\s*(?:│\s*)?([❯›>]\s*)?(\d{1,2})[.)]\s+(.*\S)\s*$/;
const SEPARATOR = /^[\s─━═-]+$/;
const TABS = /[☐☒☑✔✓].*→\s*$/;
const SINGLE_TAB = /^\s*[☐☒☑✔✓]\s+\S/;
const CHECK = /^(?:\[([ xX✔✓])\]|([☐☒☑]))\s+/;
const FREE_TEXT = /^(type something|type here|other|autre|saisir)\b/i;
const RULE = /^[\s╌┄─━═-]+$/;
const LIMIT_MENU = /usage limit reached|you(?:'|’)ve hit your (?:[\w-]+ )?limit|limit · resets |limit resets (?:at|in)|stop and wait for limit to reset|switch to usage credits/i;
const FINGERPRINT_QUESTION_CHARS = 200;
// The terminal changes width as soon as a device attaches: neither line wraps nor rules must count.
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
  return { question: collected.join(" ").replace(/\s+/g, " ").trim().replace(/^Question \d+\/\d+:\s*/, ""), steps };
}

// Where a dialog begins: a rule or a box at the left edge, the footer of the one before, or the question of Codex. The lines
// of a command are always further right, so none of them can pass for a beginning and hide what is above.
const DIALOG_RULE = /^(?:[─━═]{8,}|╭)/;
const LEFT_EDGE = /^ ?\S/;
const CODEX_QUESTION = /^ {0,2}Would you like to /;
const MAX_UNBOUNDED_LINES = 60;

// Claude Code counts down before it refuses by itself: each second would pass for another question. Its own lines are at the
// left edge; those of a command never are.
const COUNTDOWN_START = /^ ?⚠\uFE0F?\s*Claude Code will\b/;
const COUNTDOWN = /^⚠\uFE0F?\s*Claude Code will automatically block this request in \d[\dhms:. ]*, to avoid holding up an unattended session$/;
const COUNTDOWN_MAX_LINES = 8;
// A dialog taller than the terminal shows its end only, and says so under the choices.
const SCROLLED = /^\s*↑ \d+ more lines?$/;

/** Takes the lines Claude Code adds around the question out of it: the countdown, and the mark of a scrolled dialog. */
function takeNotices(lines) {
  const isScrolled = lines.slice(-4).some((line) => SCROLLED.test(line));
  const kept = isScrolled ? lines.filter((line, index) => index < lines.length - 4 || !SCROLLED.test(line)) : lines;
  const start = kept.findLastIndex((line) => COUNTDOWN_START.test(line));
  for (let end = start + 1; start >= 0 && end <= Math.min(kept.length, start + COUNTDOWN_MAX_LINES); end += 1) {
    const notice = kept.slice(start, end).map((line) => line.trim()).join(" ");
    if (COUNTDOWN.test(notice)) return { lines: [...kept.slice(0, start), ...kept.slice(end)], isScrolled, notice: notice.replace(/^⚠\uFE0F?\s*/, "") };
  }
  return { lines: kept, isScrolled, notice: "" };
}

// A command in its frame: a bar before each line, then a dashed rule at the left edge, which no line of a command reaches.
const FRAMED = /^ ?[│▏▎]/;
const DASHED_RULE = /^ ?[╌┄]{8,}$/;

/** The command as Claude Code frames it above its own remarks, or "" when there is no such frame. */
function readFramed(lines, optionLine) {
  const rule = lines.findLastIndex((line, index) => index < optionLine && DASHED_RULE.test(line));
  let start = rule;
  while (start > 0 && FRAMED.test(lines[start - 1])) start -= 1;
  return rule < 0 ? "" : lines.slice(start, rule).map((line) => line.replace(FRAMED, "")).join("\n");
}

/** The whole text above the choices, line by line; isWhole: its beginning was found. */
function readScreen(lines, optionLine, isScrolled = false) {
  const collected = [];
  let isWhole = false;
  for (let index = optionLine - 1; index >= 0 && !isWhole; index -= 1) {
    const line = lines[index];
    if (DIALOG_RULE.test(line) || (LEFT_EDGE.test(line) && FOOTER.test(line))) { isWhole = true; break; }
    isWhole = CODEX_QUESTION.test(line);
    const text = stripBox(line);
    if (text.includes("-") || !text || !RULE.test(text)) collected.unshift(text);
  }
  const text = (isWhole ? collected : collected.slice(-MAX_UNBOUNDED_LINES)).join("\n").trim();
  return { text, isWhole: isWhole && !isScrolled, isScrolled, framed: readFramed(lines, optionLine) };
}

function bareOptions(lines, start, footer) {
  const cursor = lines.findLastIndex((line, index) => index >= start && index < footer && /^\s*(?:│\s*)?❯\s+\S/.test(line));
  if (cursor < 0) return { options: [], firstLine: -1 };
  // A split-pane divider inside the line ("left │ right") is a diff/side-panel, not a dialog option.
  const isSplitPane = (line) => /\S.*│.*\S/.test(line.replace(/^\s*│/, "").replace(/│\s*$/, ""));
  const column = (line) => {
    if (isSplitPane(line)) return -1;
    const match = line.match(BARE_OPTION);
    return match ? match[1].length + match[2].length : -1;
  };
  const target = column(lines[cursor]);
  if (target < 0) return { options: [], firstLine: -1 };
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

// A terminal that cuts at its last column may cut right after a bracket.
const rejoin = (start, end) => `${start}${/[([{]$/.test(start) ? "" : " "}${end}`;

// The choices of a permission have no description: a second line is the end of the first, which the terminal had to cut.
// "Yes, and don't" must not be read without its "ask again". A question of the agent has a free answer or steps.
function joinWrapped(question, steps, options) {
  if (steps.length || options.some((option) => option.freeText) || describePrompt({ question, options }).kind !== "approval") return options;
  return options.map((option) => (option.description ? { ...option, label: rejoin(option.label, option.description), description: "" } : option));
}

export function parsePanePrompt(screen) {
  const read = String(screen || "").replace(ANSI, "").replace(/\r/g, "").split("\n").map((line) => line.trimEnd());
  while (read.length && !read[read.length - 1].trim()) read.pop();
  const { lines, isScrolled, notice } = takeNotices(read);
  const footer = lines.findLastIndex((line, index) => index >= lines.length - 4 && FOOTER.test(line));
  if (footer < 0) return null;
  const start = Math.max(0, footer - 45);
  // Quota limit screen (Claude): never treat anything above the footer as an agent question.
  if (LIMIT_MENU.test(lines.slice(start, footer + 1).join("\n"))) return null;
  let options = [];
  let firstLine = -1;
  let lastOptionLine = -1;
  for (let index = start; index < footer; index += 1) {
    const line = lines[index];
    const match = line.match(OPTION);
    const number = match ? Number(match[2]) : 0;
    if (match && number === 1) { options = []; firstLine = index; }
    if (match && number === options.length + 1) {
      lastOptionLine = index;
      const check = match[3].match(CHECK);
      const label = check ? match[3].slice(check[0].length).trim() : match[3];
      options.push({ index: number, label, description: "", selected: Boolean(match[1]), checked: check ? !/^(\[ \]|☐)/.test(check[0]) : null, freeText: FREE_TEXT.test(label) });
      continue;
    }
    if (!options.length || !line.trim() || SEPARATOR.test(line) || KEY_HINT.test(line)) continue;
    // Antigravity wraps a long option at column 0: the line is part of it when the next option follows.
    const next = lines.slice(index + 1, footer).find((candidate) => candidate.trim());
    const isBeforeOption = next && Number(next.match(OPTION)?.[2]) === options.length + 1;
    // The last option has none after it: its end is the line stuck to it, just above the footer.
    const isStuckToLast = !next && index === lastOptionLine + 1 && !stripBox(line).startsWith("Tab");
    const wrapped = !/^\s/.test(line) && (isBeforeOption || isStuckToLast);
    if (/^\s{2,}/.test(line) || wrapped) {
      const last = options[options.length - 1];
      if (wrapped && !last.description) last.label = rejoin(last.label, line.trim());
      else last.description = `${last.description} ${line.trim()}`.trim();
    } else if (!stripBox(line).startsWith("Tab") && footer - index > 2) {
      options = [];
      firstLine = -1;
    }
  }
  if (options.length < 2 || options.filter((option) => option.selected).length !== 1) ({ options, firstLine } = bareOptions(lines, start, footer));
  if (options.length < 2 || options.filter((option) => option.selected).length !== 1) return null;
  if (options.some((option) => /│/.test(option.label))) return null;
  const { question, steps } = readQuestion(lines, firstLine);
  // Quota limit menu (Claude): not a question from the agent, it must neither block the switch nor show up as a question.
  if (LIMIT_MENU.test(question) || options.some((option) => LIMIT_MENU.test(option.label))) return null;
  const fingerprint = crypto.createHash("sha1").update(JSON.stringify([compact(question).slice(-FINGERPRINT_QUESTION_CHARS), options.map((option) => compact(`${option.label}${option.description}`))])).digest("hex").slice(0, 16);
  return { question, steps, options: joinWrapped(question, steps, options), screen: readScreen(lines, firstLine, isScrolled), ...(notice ? { notice } : {}), multi: options.some((option) => option.checked !== null), fingerprint };
}

// Arrows rather than digits: the only way common to Claude and Codex, including to target the free-text field.
export function answerKeys(prompt, index, text = "") {
  const target = prompt.options.find((option) => option.index === index);
  if (!target) return null;
  const from = prompt.options.find((option) => option.selected).index;
  /** @type {Array<{ key?: string, literal?: string }>} */
  const keys = Array.from({ length: Math.abs(index - from) }, () => ({ key: index > from ? "Down" : "Up" }));
  const clean = String(text || "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 4000);
  if (target.freeText) {
    if (!clean) return null;
    keys.push({ literal: clean });
  }
  keys.push({ key: "Enter" });
  return keys;
}
