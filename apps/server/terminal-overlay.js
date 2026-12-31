// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Full-screen menus an engine opens over its composer. There, letters are shortcuts (Codex's command center: n new,
// x stop, a archive, Backspace delete), so a message must never be typed before the composer is back.
import { parsePanePrompt } from "./pane-prompt.js";
import { detectCodexApproval } from "./prompt-watcher.js";

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const COMPOSER = /^[›!](?:\s|$)/;
const EMPTY_COMPOSER = /^›\s*(?:Ask Codex to do anything\s*)?$/;
const RULE = /^\s*─{6,}\s*$/;
// "GPT-5.5 default · ~/project" right under the composer.
const COMPOSER_FOOTER = /^\s+\S.* · (?:~|\/|[A-Z]:\\)|\d+% context (?:left|used)/;
const COMPOSER_FOOTER_LINES = 4;
const FOOTER_LINES = 3;
const TRUST_LINES = 25;

const CODEX_TITLES = [
  { kind: "agents", title: /^\s*Agent command center\s+Group:/ },
  { kind: "resume", title: /^\s*Resume a previous session\s*$/ },
  { kind: "transcript", title: /^\s*(?:\/ )?T R A N S C R I P T\b/ },
];
const BROWSING_TRANSCRIPT = /^\s*Browsing transcript ·/;
const TRANSCRIPT_FOOTER = /^\s*q close · /;
const TRUST_QUESTION = /Trust this folder\?/;
const TRUST_FOOTER = /^\s*enter continue\b/;
// "enter select · esc back", "… · esc close"; on a phone width only "… c all  esc". "enter/esc confirm" accepts the choice.
const MENU_HINT = /(?:^|·|\s{2,})\s*esc(?: (?:back|close|exit|clear|cancel)\b|\s*$)/;
const CONFIRM_HINT = /^\s*enter\/esc confirm\b/;

const linesOf = (screen) => {
  const lines = String(screen || "").replace(ANSI, "").replace(/\r/g, "").split("\n").map((line) => line.trimEnd());
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
};

// Index of the composer's first line, -1 when a menu took its place. A sent message starts with the same glyph: only the
// composer has a rule right above it, or the model and folder right below. A redraw can also leave an old composer in
// the scrollback: the live one has nothing but its footer below.
function composerLine(lines) {
  const index = lines.findLastIndex((line) => COMPOSER.test(line));
  if (index < 0) return -1;
  const isRuled = RULE.test(lines[index - 1] || "");
  const below = lines.slice(index + 1);
  const end = below.findIndex((line) => (isRuled ? RULE.test(line) : !line));
  const footer = end < 0 ? [] : below.slice(end + 1).filter(Boolean);
  if (footer.length > COMPOSER_FOOTER_LINES) return -1;
  return isRuled || footer.some((line) => COMPOSER_FOOTER.test(line)) ? index : -1;
}

// Which part of the menu has the keyboard: one Escape closes one layer, and the next is sent only once it changed.
function agentsLayer(lines, footer) {
  if (lines.some((line) => /^\s*enter select · esc back/.test(line))) return "confirm";
  if (lines.some((line) => /^\s*Task shortcuts\s*$/.test(line))) return "help";
  return /enter rename|Tab sort/.test(footer) ? "field" : "list";
}

function codexOverlay(lines) {
  if (composerLine(lines) >= 0) return null;
  const footer = lines.filter(Boolean).slice(-FOOTER_LINES);
  const hints = footer.join("\n");
  if (TRUST_QUESTION.test(lines.slice(-TRUST_LINES).join(" ").replace(/\s+/g, " ")) && footer.some((line) => TRUST_FOOTER.test(line))) {
    return { kind: "trust", layer: "", back: null };
  }
  if (BROWSING_TRANSCRIPT.test(footer.at(-1) || "")) return { kind: "transcript", layer: "browse", back: "Escape" };
  if (footer.some((line) => TRANSCRIPT_FOOTER.test(line))) return { kind: "transcript", layer: "page", back: "C-t" };
  const start = lines.findLastIndex((line) => CODEX_TITLES.some(({ title }) => title.test(line)));
  const kind = CODEX_TITLES.find(({ title }) => title.test(lines[start] || ""))?.kind;
  const body = lines.slice(start + 1);
  if (kind && !body.some((line) => COMPOSER.test(line))) {
    // No task left to go back to: the command center drops "esc back" and Escape does nothing.
    if (kind === "agents") return { kind, layer: agentsLayer(body, hints), back: /\besc back\b/.test(hints) ? "Escape" : null };
    return { kind, layer: /\besc clear\b/.test(hints) ? "search" : "list", back: "Escape" };
  }
  if (footer.some((line) => CONFIRM_HINT.test(line))) return { kind: "menu", layer: "", back: null };
  return MENU_HINT.test(footer.at(-1) || "") ? { kind: "menu", layer: "", back: "Escape" } : null;
}

/**
 * Menu covering the composer, or null.
 * back: the key that closes its top layer, null when only the person can leave it.
 * @returns {{ kind: string, layer: string, back: string | null } | null}
 */
export function terminalOverlay(screen, assistant) {
  return assistant === "codex" ? codexOverlay(linesOf(screen)) : null;
}

// Left on an empty Codex composer opens the command center; anywhere else it moves the cursor.
export function leftOpensMenu(screen, assistant) {
  if (assistant !== "codex") return false;
  const lines = linesOf(screen);
  const index = composerLine(lines);
  return index >= 0 && EMPTY_COMPOSER.test(lines[index]);
}

// An approval or a question also replaces the composer; Escape would refuse it, so only the person closes it.
const openQuestion = (screen) => composerLine(linesOf(screen)) < 0 && (Boolean(parsePanePrompt(screen)) || detectCodexApproval(screen));

const MENU_ENGINES = new Set(["claude", "claude-design", "antigravity"]);
const MAX_LAYERS = 5;
const POLL_MS = 150;
const LAYER_TIMEOUT_MS = 3000;
const BLANK_TIMEOUT_MS = 3000;

/**
 * Brings the composer back, one checked key at a time. A key that changes nothing is never repeated: a late Escape
 * reaching the composer would interrupt the running turn.
 * @param {{ capture: () => Promise<string>, press: (key: string) => Promise<unknown>, assistant: string, wait?: (ms: number) => Promise<unknown> }} options
 * @returns {Promise<{ ok: boolean, kind: string | null, closed: boolean }>} kind: what still covers the composer, "blank" when nothing is drawn
 */
export async function returnToComposer({ capture, press, assistant, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  // Claude and Antigravity open no menu a key of ours should close, but their questions swallow a typed message too.
  if (MENU_ENGINES.has(assistant)) return parsePanePrompt(await capture()) ? { ok: false, kind: "question", closed: false } : { ok: true, kind: null, closed: false };
  if (assistant !== "codex") return { ok: true, kind: null, closed: false };
  let screen = await capture();
  let closed = false;
  // A relaunched engine has not drawn yet, a killed one never will: neither can take text.
  for (let waited = 0; !linesOf(screen).length && waited < BLANK_TIMEOUT_MS; waited += POLL_MS) {
    await wait(POLL_MS);
    screen = await capture();
  }
  if (!linesOf(screen).length) return { ok: false, kind: "blank", closed };
  for (let step = 0; step <= MAX_LAYERS; step += 1) {
    if (openQuestion(screen)) return { ok: false, kind: "question", closed };
    const overlay = terminalOverlay(screen, assistant);
    if (!overlay) return { ok: true, kind: null, closed };
    if (!overlay.back || step === MAX_LAYERS) return { ok: false, kind: overlay.kind, closed };
    await press(overlay.back);
    let changed = false;
    for (let waited = 0; waited < LAYER_TIMEOUT_MS && !changed; waited += POLL_MS) {
      await wait(POLL_MS);
      screen = await capture();
      const next = terminalOverlay(screen, assistant);
      // A half-drawn screen shows neither a menu nor the composer: keep reading.
      changed = next ? next.kind !== overlay.kind || next.layer !== overlay.layer : composerLine(linesOf(screen)) >= 0 || openQuestion(screen);
    }
    if (!changed) return { ok: false, kind: overlay.kind, closed };
    closed = true;
  }
  return { ok: false, kind: null, closed };
}
