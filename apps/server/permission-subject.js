// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What an open permission is about, said once for every screen that can answer it. The words of the agent never stand for
// the command: either the terminal names a call of the transcript, shown exactly, or the terminal's own text is shown.
import crypto from "node:crypto";
import { describePrompt } from "../../packages/shared/approval-card.js";
import { redactSecrets } from "./tool-activity.js";

// Characters that move, hide or reorder the others, and spaces that are not a plain space.
const INVISIBLE = /(?![\n\t ])[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const LONG_SPACES = / {12,}/g;
// A shorter common part could belong to many commands.
const MIN_PART_CHARS = 40;
const COMMAND_TITLES = ["bashcommand", "powershellcommand"];
const FILE_KINDS = new Set(["edit", "write", "read"]);
const FILE_ASKED = /\b(?:make this edit to|create|overwrite|write to|edit|read)\s+(\S.*?)\s*\?$/i;

const codePoint = (char) => `⟨U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`;

/** The text with its line breaks and invisible characters written out, so that none of them can hide or move the rest. */
export function visibleText(text, { isMarkingBreaks = true } = {}) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(INVISIBLE, codePoint)
    .replace(/\t/g, "⇥ ")
    .replace(LONG_SPACES, (spaces) => ` ⟨${spaces.length} spaces⟩ `)
    .replace(/\n+/g, (breaks) => {
      if (!isMarkingBreaks) return breaks.length > 2 ? "\n\n" : breaks;
      return breaks.length > 2 ? `↵×${breaks.length}\n` : "↵\n".repeat(breaks.length);
    });
}

// The terminal wraps, pads and frames: only the other characters count, and it may have dropped the invisible ones.
const compact = (text) => String(text ?? "").replace(INVISIBLE, "").replace(/[\s╌┄─━═│]+/g, "");

function isCommandNamed(said, command, purpose) {
  if (!command) return false;
  // Codex: "Reason: … $ command".
  if (said.endsWith(`$${command}`) && /^(reason:[^$]*)?$/i.test(said.slice(0, -command.length - 1))) return true;
  // Claude Code: "Bash command", the command, then what the agent says of it.
  const isRestExplained = (rest) => !rest || (Boolean(purpose) && rest.startsWith(purpose));
  const title = COMMAND_TITLES.find((item) => said.toLowerCase().startsWith(item));
  if (title) {
    const body = said.slice(title.length);
    if (body.startsWith(command)) return isRestExplained(body.slice(command.length));
    const cutAt = body.indexOf("…");
    return cutAt >= MIN_PART_CHARS && command.startsWith(body.slice(0, cutAt)) && isRestExplained(body.slice(cutAt + 1));
  }
  // The top of a long command has left the screen: its end is still there.
  const end = purpose && said.includes(purpose) ? said.slice(0, said.lastIndexOf(purpose)) : said;
  return end.length >= MIN_PART_CHARS && command.endsWith(end);
}

// Claude Code frames a command it has remarks on: the frame holds the command alone, or its end when the dialog is scrolled.
function isFramedCommand(screen, command) {
  const framed = compact(screen?.framed);
  if (!framed || !command) return false;
  return framed === command || (screen.isScrolled && framed.length >= MIN_PART_CHARS && command.endsWith(framed));
}

function isFileNamed(title, file) {
  const asked = compact(title.match(FILE_ASKED)?.[1]);
  const full = compact(file);
  return Boolean(asked) && (full === asked || full.endsWith(`/${asked}`));
}

const screenText = (prompt) => prompt.screen?.text ?? prompt.question;

function terminalSubject(prompt, card) {
  const lines = String(screenText(prompt)).split("\n");
  // The question itself has its own line in the card.
  if (lines.length > 1 && compact(lines.at(-1)) === compact(card.title)) lines.pop();
  else if (lines.length > 1 && compact(lines[0]) === compact(card.title)) lines.shift();
  const raw = lines.join("\n").trim();
  const safe = redactSecrets(raw);
  const isCut = /…|\+\d+ (?:more )?lines/.test(raw) || prompt.screen?.isWhole === false;
  return { source: "terminal", callId: null, kind: null, name: null, purpose: "", text: visibleText(safe, { isMarkingBreaks: false }), isShortened: isCut || safe !== raw };
}

/** What the open permission is about, or null for an ordinary question. */
export function askedAbout(prompt, calls = []) {
  const card = prompt ? describePrompt(prompt) : null;
  if (card?.kind !== "approval") return null;
  const whole = compact(screenText(prompt));
  const title = compact(card.title);
  const said = title && whole.endsWith(title) ? whole.slice(0, -title.length) : title && whole.startsWith(title) ? whole.slice(title.length) : whole;
  const named = (calls || []).filter((call) => call.status === "running").flatMap((call) => {
    const command = compact(call.command);
    if (command) return isFramedCommand(prompt.screen, command) || isCommandNamed(said, command, compact(call.detail)) ? [{ call, exact: call.command, purpose: call.detail }] : [];
    const isFile = FILE_KINDS.has(call.kind) && call.path && isFileNamed(card.title, call.path);
    return isFile ? [{ call, exact: call.path, purpose: "" }] : [];
  });
  // Nothing named, or two calls the screen could mean: it speaks for itself.
  if (!named.length || new Set(named.map((item) => item.exact)).size > 1) return terminalSubject(prompt, card);
  const [{ call, exact, purpose }] = named;
  const safe = redactSecrets(exact);
  // A masked secret may have swallowed what follows it: the reader is told that a part is missing.
  return { source: "call", callId: call.id, kind: call.kind, name: call.name, purpose: visibleText(redactSecrets(purpose || "")), text: visibleText(safe), isShortened: safe !== exact };
}

const digest = (kind, text) => `${kind}:${crypto.createHash("sha1").update(text).digest("hex").slice(0, 16)}`;
const screenKey = (prompt) => digest("screen", compact(screenText(prompt)));

/** The open question with what it is about; the terminal's lines stay on the server. */
export function withAsked(prompt, calls) {
  if (!prompt) return null;
  const { screen, ...shown } = prompt;
  const asked = askedAbout(prompt, calls);
  return asked ? { ...shown, asked: { ...asked, key: asked.callId ? digest("call", asked.callId) : screenKey(prompt) } } : shown;
}

/**
 * Is what is asked now what was read? The same choices ("Yes", "No") do not make the same permission. Null: not a permission.
 */
export function isSamePermission(prompt, calls, { fingerprint, askedKey }) {
  const asked = withAsked(prompt, calls)?.asked;
  if (!asked) return null;
  // The terminal's text was shown, and its call has been found in the transcript since: the text decides.
  return askedKey ? askedKey === asked.key || askedKey === screenKey(prompt) : prompt.fingerprint === fingerprint;
}
