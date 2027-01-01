// SPDX-License-Identifier: AGPL-3.0-only
// After Enter, the message must have left the CLI's input area. Under load, or after a long paste
// the CLI is still absorbing, Enter can be swallowed: the text stays typed and nothing is sent.
// Terminal websocket messages that write into the CLI (ordered queue, numbered acknowledgements).
export const TERMINAL_WRITE_TYPES = Object.freeze(["input", "submit", "force-submit", "key", "unstick-auto"]);

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
// Prompt glyphs: Claude/Grok ❯, Codex ›, Antigravity/Gemini/Copilot/Kiro >, Cursor →; Gemini and Cursor draw them inside a │ box.
const PROMPT = /^\s*(?:[│┃]\s*)?[❯›>→](?:\s|$)/;
const GLYPH_PROMPT = /^\s*(?:[│┃]\s*)?[❯›→](?:\s|$)/;
// The real input line starts at column 0 (or right after the box edge); continuation lines are indented.
const INPUT_PROMPT = /^(?:\s*[│┃] ?)?[❯›>→](?:\s|$)/;
// Shell mode (leading "!"): Claude "! for shell mode", Codex "Shell mode", Antigravity "activated bash mode".
const SHELL_PROMPT = /^(?:\s*[│┃] ?)?!(?:\s|$)/;
const SHELL_FOOTER = /! for shell mode|\bshell mode\b|\bbash mode\b/i;
const PROMPT_START = /^\s*(?:[│┃]\s*)?[❯›>→!](?:\s|$)/;
const SPINNER_LINE = /^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]\s+\S/;
const BORDER = /^\s*[─━╭╰╹▀]{6,}/;
const BOX_EDGE = /^\s*[│┃]\s?/;
// Long paste placeholders: Claude "[Pasted text #1 +42 lines]", Codex "[Pasted Content 1221 chars]", OpenCode "[Pasted ~3 lines]",
// Noyau ACP bridge "[+3 lignes]".
const PASTED = /\[Pasted (?:text|Content)\b|\[Pasted ~\d+ lines?\]|\[\+\d+ lignes?\]/i;
// Invisible characters (Unicode tags, bidi marks, zero-width, variation selectors) that Claude Code strips from a paste:
// it then holds the message ("Removed 1 invisible character · review and press Enter to send") and ignores our Enter.
// Joiners and selectors right after an emoji, keycap base or another selector stay: they build composed emojis.
// eslint-disable-next-line no-misleading-character-class -- lone joiners and selectors are what this strips
const INVISIBLE = /[\u{E0000}-\u{E007F}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u200B\u200C\u2060\uFEFF\u180B-\u180D\u180F\u{E0100}-\u{E01EF}]/gu;
// eslint-disable-next-line no-misleading-character-class -- lone joiners and selectors are what this strips
const LOOSE_JOINER = /(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}0-9#*\uFE0F])[\u200D\uFE00-\uFE0F]/gu;
export const stripInvisible = (value) => String(value ?? "").replace(INVISIBLE, "").replace(LOOSE_JOINER, "");
// Claude Code's hold notice after it removed invisible characters: the message waits in the input for Enter.
const HELD_FOR_REVIEW = /invisible characters? · .*press \S+ to send/i;
const squash = (value) => stripInvisible(String(value || "").replace(ANSI, "")).replace(/\s+/g, "");

function lastIndex(lines, pattern) {
  for (let index = lines.length - 1; index >= 0; index -= 1) if (pattern.test(lines[index])) return index;
  return -1;
}

const lastFilled = (lines) => { let end = lines.length - 1; while (end >= 0 && !lines[end].trim()) end -= 1; return end; };

// OpenCode draws no prompt glyph: its input is the ┃ block closed by the ╹▀▀ bar. On the home screen tips and the
// folder sit up to a dozen lines below the bar. The block's last line is the agent and model ("Build · Big Pickle …").
function openCodeRegion(lines) {
  const end = lastFilled(lines);
  const from = Math.max(0, end - 16);
  const bar = lastIndex(lines.slice(from, end + 1), /^\s*╹▀{3,}/);
  if (bar < 0) return null;
  const stop = from + bar;
  let start = stop;
  while (start > 0 && /^\s*┃/.test(lines[start - 1])) start -= 1;
  const block = lines.slice(start, stop).map((line) => line.replace(BOX_EDGE, ""));
  const status = lastIndex(block, /\S/);
  if (status > 0 && /^\s*\S+ · \S/.test(block[status]) && !block[status - 1].trim()) block.splice(status);
  return block.join("\n").trim();
}

// Gemini CLI frames its input (and each sent message) between a ▄▄▄ bar and a ▀▀▀ bar; the input is the frame just
// above the footer, its first line starts with " > ".
function barredRegion(lines) {
  const end = lastFilled(lines);
  const bottom = lastIndex(lines.slice(Math.max(0, end - 5), end + 1), /^\s*▀{6,}\s*$/);
  if (bottom < 0) return null;
  const stop = Math.max(0, end - 5) + bottom;
  const top = lastIndex(lines.slice(Math.max(0, stop - 40), stop), /^\s*▄{6,}\s*$/);
  if (top < 0) return null;
  return lines.slice(Math.max(0, stop - 40) + top + 1, stop).join("\n").replace(/^\s*>\s/, "").replace(/^ {3}/gm, "").trim();
}

// Pi draws no prompt glyph either: its editor is the text between the last two ─ rules near the bottom. During a turn
// the upper rule carries the spinner ("── ⠹ Working ───").
function ruledRegion(lines) {
  const end = lastFilled(lines);
  const rules = [];
  for (let index = end; index >= Math.max(0, end - 14) && rules.length < 2; index -= 1) {
    // A rule cut by a narrower window goes on the next line: both pieces are one rule.
    if (rules.length && index === rules[0] - 1 && /^\s*─{6,}\s*$/.test(lines[index])) rules[0] = index;
    else if (rules.length ? /^\s*─{2,}(?:\s.*?\s)?─{6,}\s*$/.test(lines[index]) : /^\s*─{6,}\s*$/.test(lines[index])) rules.push(index);
  }
  if (rules.length < 2) return null;
  return lines.slice(rules[1] + 1, rules[0]).join("\n").trim();
}

// Claude Code scrolls a text taller than its input: the rule then says what is hidden ("─── ↑ 12 more ───"), and the
// prompt glyph is out of sight. Lines on screen between the two rules, null when the input is not scrolled.
const SCROLLED_ABOVE = /^\s*─{2,}\s↑\s.*\s─{2,}\s*$/;
const SCROLLED_BELOW = /^\s*─{2,}\s↓\s.*\s─{2,}\s*$/;
function scrolledBox(lines) {
  const end = lastFilled(lines);
  const bottom = lines.findLastIndex((line) => BORDER.test(line) || SCROLLED_BELOW.test(line));
  if (bottom < 0 || bottom < end - 6) return null;
  const isRule = (line) => BORDER.test(line) || SCROLLED_ABOVE.test(line);
  let stop = bottom;
  // A rule cut by a narrower window goes on the next line.
  while (stop > 0 && (BORDER.test(lines[stop - 1]) || SCROLLED_BELOW.test(lines[stop - 1]))) stop -= 1;
  const top = lines.slice(0, stop).findLastIndex(isRule);
  if (top < 0) return null;
  const isAbove = SCROLLED_ABOVE.test(lines[top]) || (top > 0 && SCROLLED_ABOVE.test(lines[top - 1]));
  return isAbove || lines.slice(stop, bottom + 1).some((line) => SCROLLED_BELOW.test(line)) ? lines.slice(top + 1, stop) : null;
}
/**
 * The scrolled input holds this text and nothing else: every line on screen comes from it, and the input is not taller
 * than it. Messages of agents share lines, and Enter would send everything the input holds.
 * @param {string[]} lines @param {string} text
 */
function scrolledHolds(lines, text) {
  const box = scrolledBox(lines);
  if (!box) return false;
  const whole = squash(String(text || "").replace(/^\s*!/, ""));
  const seen = box.map(squash).filter((line) => line.length >= 12);
  if (!seen.length || !seen.every((line) => whole.includes(line.replace(/^[❯›>]/, "")))) return false;
  const start = lines.lastIndexOf(box[0]);
  const hidden = lines.slice(Math.max(0, start - 2)).filter((line) => SCROLLED_ABOVE.test(line) || SCROLLED_BELOW.test(line))
    .reduce((sum, line) => sum + Number(line.replace(/\D/g, "")), 0);
  // The rule is as wide as the window. Words that do not fit go to the next line: a third more rows than the count of letters.
  const width = Math.max(20, ...lines.filter((line) => BORDER.test(line) || SCROLLED_ABOVE.test(line) || SCROLLED_BELOW.test(line)).map((line) => line.trim().length)) - 4;
  const rows = String(text).split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil((line.length * 4) / (width * 3))), 0);
  return hidden + box.length <= rows + 2;
}

// Text of the input area: from the prompt line down to the frame or the first blank line.
export function inputRegion(screen) {
  const lines = String(screen || "").replace(ANSI, "").replace(/\r/g, "").split("\n");
  const openCode = openCodeRegion(lines);
  if (openCode !== null) return openCode;
  const scrolled = scrolledBox(lines);
  if (scrolled) return scrolled.join("\n").replace(PROMPT, "").trim();
  const barred = barredRegion(lines);
  if (barred !== null) return barred;
  // A quoted line ("> …") inside a multi-line message also looks like a prompt: it is indented, the real prompt is not.
  const tail = lines.filter((line) => line.trim()).slice(-4).join("\n");
  const ruled = ruledRegion(lines);
  if (ruled !== null && !PROMPT_START.test(ruled)) return ruled;
  let start = SHELL_FOOTER.test(tail) ? lastIndex(lines, SHELL_PROMPT) : -1;
  if (start < 0) start = lastIndex(lines, INPUT_PROMPT);
  if (start < 0 && ruled !== null) return ruled.replace(PROMPT, "");
  if (start < 0) start = lastIndex(lines, GLYPH_PROMPT);
  if (start < 0) start = lastIndex(lines, PROMPT);
  if (start < 0) return "";
  // Line CLIs (Kiro, Noyau's ACP bridge) hide their prompt during a turn: the last prompt line is then the sent
  // message itself, followed by the spinner. That is history, not input.
  if (lines.slice(start + 1).some((line) => SPINNER_LINE.test(line))) return "";
  // Blank lines belong to the text when the end of the input is drawn: a rule on both sides, or Codex's model line.
  const end = lastFilled(lines);
  let close = lines.findLastIndex((line, index) => index > start && (BORDER.test(line) || CODEX_FOOTER.test(line)));
  while (close - 1 > start && BORDER.test(lines[close]) && BORDER.test(lines[close - 1])) close -= 1;
  const isClosed = close > 0 && close >= end - 6 && (!BORDER.test(lines[close]) || BORDER.test(lines[start - 1] || ""));
  const region = [lines[start].replace(SHELL_PROMPT, "").replace(PROMPT, "")];
  for (const line of lines.slice(start + 1, isClosed ? close : undefined)) {
    if ((!line.trim() && !isClosed) || BORDER.test(line) || /^\s*[╰└]/.test(line)) break;
    region.push(line.replace(BOX_EDGE, ""));
  }
  return region.join("\n").replace(/\s*[│┃]\s*$/gm, "");
}

// Sign-in, folder-trust and missing-key screens (recorded on the real CLIs): no input box, keystrokes pick menu entries
// or become an authorization code, and a message sent there never reaches the model.
const BLOCKED_SCREEN = [
  /do you trust the files in this folder\?|confirm folder trust|trusting lets kiro use this workspace/i, // Gemini, Copilot, Kiro, Freehand
  /how would you like to authenticate|enter the authorization code:|please visit the following url to authorize|logging in with google\.\.\./i, // Gemini
  /you are not logged in\. login now\?|confirm the following code in the browser/i, // Kiro
  /press any key to log in|signing in with the browser|the provided api key is invalid|check you have the right key, create a new one/i, // Cursor
  /approve in your browser to finish signing in/i, // Grok
  /no api key found for the selected model/i, // Pi: the message is dropped
  /nothing to sign requests with yet\. pick how the model is reached/i, // Freehand
];

// Claude, Codex, Antigravity and the ACP bridge have their own launch handling; their transcripts may quote these lines.
export const OWN_LAUNCH_HANDLING = new Set(["claude", "codex", "antigravity", "acp", "shell"]);

// The deepest recorded match sits 15 non-empty lines above the bottom (Gemini's auth menu).
export function blockedScreen(screen, assistant = "") {
  if (OWN_LAUNCH_HANDLING.has(assistant)) return false;
  const bottom = String(screen || "").replace(ANSI, "").split("\n").filter((line) => line.trim()).slice(-16).join("\n");
  return BLOCKED_SCREEN.some((pattern) => pattern.test(bottom));
}

// True if the sent message is still in the input (text, or "[Pasted text #1]" for a long paste).
export function stillInInput(screen, text) {
  // A long paste scrolls the prompt line out of the input box; the notice alone says the message is waiting.
  if (HELD_FOR_REVIEW.test(String(screen || "").replace(ANSI, "").split("\n").filter((line) => line.trim()).slice(-40).join("\n"))) return true;
  // The start of a scrolled text is out of sight.
  const lines = plainLines(screen);
  if (scrolledBox(lines)) return scrolledHolds(lines, text);
  const region = inputRegion(screen);
  if (!region.trim()) return false;
  if (PASTED.test(region)) return true;
  // A leading "!" switches Claude, Codex and Antigravity to shell mode: the CLI shows it as the prompt, not as text.
  const needle = squash(String(text || "").replace(/^\s*!/, "")).slice(0, 40);
  return needle.length >= 2 && squash(region).includes(needle);
}

/** The input visibly holds this text. A long one shows only some of its lines. @param {string} screen @param {string} text */
export function inputHolds(screen, text) {
  if (stillInInput(screen, text)) return true;
  if (scrolledBox(plainLines(screen))) return false;
  const whole = squash(String(text || "").replace(/^\s*!/, ""));
  const region = inputRegion(screen);
  return Boolean(whole) && (squash(region) === whole || region.split("\n").map(squash).some((line) => line.length >= 12 && whole.includes(line)));
}

/**
 * No input is drawn: the program reads plain lines, and the screen ends with exactly what was typed. A menu always has
 * its own choices or keys there. @param {string} screen @param {string} text
 */
export function endsWithText(screen, text) {
  const wanted = squash(String(text || "").trim().split("\n").at(-1));
  const lines = String(screen || "").split("\n").map(squash).filter(Boolean);
  let end = "";
  while (wanted && lines.length && end.length < wanted.length) end = `${lines.pop()}${end}`;
  return Boolean(wanted) && end === wanted;
}

// Dimmed text is the engine's own suggestion in an empty input.
const DIMMED = /\x1b\[2m[^\x1b]*/g;
// Antigravity 1.6 starts with a tip in its empty input, in full colour.
const EMPTY_INPUT = /^\s*[❯›>]\s*(?:Ask Codex to do anything|Auto mode: [^\n]*\(shift\+tab to cycle\))?\s*$/;

// Codex up to 0.17x draws no rules: its input goes from its glyph to the line that names the model and the folder.
const CODEX_FOOTER = /^\s+\S.* · [~/]/;
function codexBox(lines, end) {
  const from = Math.max(0, end - 6);
  const footer = lastIndex(lines.slice(from, end + 1), CODEX_FOOTER) + from;
  const start = footer < from ? -1 : lastIndex(lines.slice(0, footer), /^[›!](?:\s|$)/);
  return start < 0 ? null : lines.slice(start, footer).filter((line) => line.trim());
}

// Lines of the input, null when it is not drawn near the bottom.
const plainLines = (styled) => String(styled || "").replace(DIMMED, "").replace(ANSI, "").replace(/\r/g, "").split("\n").map((line) => line.trimEnd());
function inputBox(styled) {
  const lines = plainLines(styled);
  const end = lastFilled(lines);
  const rules = lines.flatMap((line, index) => (BORDER.test(line) ? [index] : []));
  if (!rules.length || rules.at(-1) < end - 6) return codexBox(lines, end);
  let bottom = rules.length - 1;
  while (bottom > 0 && rules[bottom - 1] === rules[bottom] - 1) bottom -= 1;
  return bottom < 1 ? null : lines.slice(rules[bottom - 1] + 1, rules[bottom]).filter((line) => line.trim());
}

/**
 * The input is on screen and holds nothing: what was typed went elsewhere (a menu, a CLI still starting). Any doubt
 * answers false: typing a message a second time would double it. styled: captured with its colours.
 */
export function inputIsEmpty(styled) {
  if (scrolledBox(plainLines(styled))) return false;
  const input = inputBox(styled);
  return input?.length === 1 && EMPTY_INPUT.test(input[0]);
}

/** An input box is on screen, with someone's text or without. */
export const hasInput = (styled) => Boolean(scrolledBox(plainLines(styled))) || /^\s*[❯›>!]/.test(inputBox(styled)?.[0] || "");

// Sends Enter again while the message stays in the input; touches nothing otherwise (menu, empty input, CLI queue).
export async function confirmSubmitted({ capture, pressEnter, text, assistant = "", attempts = 2, delayMs = 1200, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    await wait(delayMs);
    const screen = await capture().catch(() => null);
    // A sign-in or trust screen swallowed the text: not sent, and Enter again would answer the CLI's question.
    if (screen !== null && blockedScreen(screen, assistant)) return { confirmed: false, retries: attempt, blocked: true };
    if (screen === null || !stillInInput(screen, text)) return { confirmed: screen !== null, retries: attempt };
    if (attempt < attempts) await pressEnter();
  }
  return { confirmed: false, retries: attempts };
}

// Text already visible in the terminal (outside the input): the CLI received it, even if the transcript does not show it yet.
function shownOnScreen(screen, text) {
  const needle = squash(text).slice(0, 40);
  return needle.length >= 2 && squash(screen).includes(needle);
}

/**
 * Automatic retry of a message the thread did not see arrive (the client already found it missing from two transcript
 * readings, agent idle). Picks the safest action, never typing the same message twice:
 * - enter: the text stayed in the input (Enter swallowed), Enter is enough;
 * - delivered: the text is on screen outside the input, the CLI received it, retype nothing;
 * - busy: menu open, agent working, send in progress or unreadable screen, touch nothing;
 * - stopped: the person stopped the agent after sending it, starting it again is theirs to decide;
 * - resend: the text never reached the CLI (keystrokes lost at startup or during sleep), it is typed again.
 */
/**
 * Messages being typed into a CLI, per agent. An automatic resend must not double a message still in flight, but the old
 * fixed 15 s window from the start of typing also covered the client's first automatic attempt (8 s after sending):
 * a lost message got "busy", waited 8 s more and burned one of its two attempts. In flight now means: typing, Enter and
 * the submit check are still running, or they ended less than `settleMs` ago (the CLI may still be drawing it).
 */
export class SendLedger {
  constructor({ settleMs = 2500, maxMs = 120_000, now = () => Date.now() } = {}) {
    Object.assign(this, { settleMs, maxMs, now, entries: new Map() });
  }

  start(id, text) {
    this.entries.set(id, { text: String(text || "").trim(), startedAt: this.now(), settledAt: 0 });
    if (this.entries.size > 500) this.entries.delete(this.entries.keys().next().value);
  }

  lastText(id) { return this.entries.get(id)?.text || ""; }

  settle(id) {
    const entry = this.entries.get(id);
    if (entry && !entry.settledAt) entry.settledAt = this.now();
  }

  inFlight(id, text) {
    const entry = this.entries.get(id);
    if (!entry || entry.text !== String(text || "").trim()) return false;
    const now = this.now();
    // maxMs: a drain that never settled (crashed socket) must not block recovery forever.
    return entry.settledAt ? now - entry.settledAt < this.settleMs : now - entry.startedAt < this.maxMs;
  }
}

/**
 * "Send now" after the interrupt key (Escape) on engines without a dedicated shortcut: the CLI may have put its queued
 * message back into the input (Codex), kept it queued on screen, or dropped it. Enter for the first two, retype if gone.
 * "blocked": sign-in or trust screen, send no key at all.
 */
export function sendNowPlan({ screen, text, assistant = "" }) {
  if (typeof screen !== "string" || !String(text || "").trim()) return "enter";
  if (blockedScreen(screen, assistant)) return "blocked";
  if (stillInInput(screen, text) || shownOnScreen(screen, text)) return "enter";
  return "retype";
}

export function unstickPlan({ screen, history = "", text, working = false, menu = false, typedRecently = false, held = false, assistant = "" }) {
  if (held) return "stopped";
  if (typeof screen !== "string" || !String(text || "").trim()) return "busy";
  // Sign-in or trust screen: typing there answers the CLI's own question; wait for the person.
  if (menu || blockedScreen(screen, assistant)) return "busy";
  if (stillInInput(screen, text)) return "enter";
  if (working || typedRecently) return "busy";
  // history: the screen plus the terminal's recent history, for a message already received then pushed off screen by the reply.
  if (shownOnScreen(screen, text) || shownOnScreen(history, text)) return "delivered";
  return "resend";
}
