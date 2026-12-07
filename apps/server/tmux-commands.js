// SPDX-License-Identifier: AGPL-3.0-only
// Pure builders of tmux command lines: typing text into a pane, pasting multi-line messages, chaining commands.
import crypto from "node:crypto";
import { stripInvisible } from "./submit-confirm.js";
import { isGenericEngine } from "./engine-registry.js";

// tmux refuses one argument much past a few KB: text is sent in pieces of at most this size.
const CHUNK_BYTES = 3000;
// Semicolons sent as hex keys, at most this many per send-keys.
const HEX_KEYS_PER_COMMAND = 1000;
const SEMICOLON_HEX = "3b";

// The only argument run() hands tmux as a bare ";": every other one is escaped, so no data can end a tmux command.
export const TMUX_SEPARATOR = Object.freeze({ toString: () => ";" });

// tmux reads an argument ending in ";" as a command separator; "\;" at the very end stands for a literal ";".
export function tmuxArgument(value) {
  return value.endsWith(";") ? `${value.slice(0, -1)}\\;` : value;
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// Splits text into pieces of at most CHUNK_BYTES UTF-8 bytes, never inside a character.
function splitByBytes(text) {
  const chunks = [];
  let chunk = "";
  let bytes = 0;
  for (const character of text) {
    const size = Buffer.byteLength(character);
    if (bytes + size > CHUNK_BYTES && chunk) {
      chunks.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += character;
    bytes += size;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

// Text typed as literal keys. tmux takes a final ";" for a command separator and swallows it: those semicolons are sent as hex.
export function literalKeyCommands(target, data) {
  const commands = [];
  for (const part of splitByBytes(String(data ?? ""))) {
    const tail = part.match(/;+$/)?.[0] || "";
    const head = part.slice(0, part.length - tail.length);
    if (head) commands.push(["send-keys", "-t", target, "-l", "--", head]);
    for (let index = 0; index < tail.length; index += HEX_KEYS_PER_COMMAND) {
      const count = Math.min(HEX_KEYS_PER_COMMAND, tail.length - index);
      commands.push(["send-keys", "-t", target, "-H", ...Array(count).fill(SEMICOLON_HEX)]);
    }
  }
  return commands;
}

// Codex treats raw multi-line input as keyboard events, not one paste. Bracket
// it explicitly so the following Enter submits the entire message exactly once.
export function terminalSubmitPayload(assistant, text) {
  const value = String(text ?? "");
  // Codex, Antigravity and the ACP bridge understand bracketed paste: newlines stay inside one message.
  // Antigravity redraws on every typed newline: 60 raw lines took over a minute, one paste is instant.
  if (!["codex", "antigravity", "acp"].includes(assistant) || !/[\r\n]/.test(value)) return value;
  if (value.includes("\x1b[200~") || value.includes("\x1b[201~")) throw new Error("Invalid paste: terminal control sequence detected.");
  return `\x1b[200~${value}\x1b[201~`;
}

/**
 * Keys that type a message into an engine's input. Registry engines (Gemini, OpenCode, Cursor, Grok, Kiro, Copilot, Pi,
 * custom) get multi-line text through a tmux buffer pasted with -p: bracketed when the TUI asked for it, so a newline
 * never submits half a message; -r keeps LF, so a TUI without bracketed paste receives exactly what send-keys typed.
 */
export function submitTextCommands(target, assistant, text) {
  const value = stripInvisible(text);
  if (!isGenericEngine(assistant) || assistant === "acp" || !/[\r\n]/.test(value)) return literalKeyCommands(target, terminalSubmitPayload(assistant, value));
  const buffer = `noyau-send-${crypto.randomBytes(4).toString("hex")}`;
  const commands = splitByBytes(value).map((part, index) => ["set-buffer", ...(index ? ["-a"] : []), "-b", buffer, "--", part]);
  commands.push(["paste-buffer", "-p", "-r", "-d", "-b", buffer, "-t", target]);
  return commands;
}

// These engines queue Enter while working; this shortcut admits the message to the active turn.
export function steerKeys(assistant) {
  if (assistant === "claude" || assistant === "claude-design") return ["C-x", "C-s"];
  if (assistant === "antigravity") return ["M-m"];
  return null;
}

export const STEER_SETTLE_MS = 400;

// Several tmux commands in one call, run in order.
export function chainCommands(commands) {
  return commands.flatMap((command, index) => (index ? [TMUX_SEPARATOR, ...command] : command));
}

function commandBytes(command) {
  let size = 1;
  for (const value of command) size += Buffer.byteLength(String(value)) + 1;
  return size;
}

// Bound each tmux command message, not just each individual argument.
export function batchTmuxCommands(commands, maxBytes = 6000) {
  const batches = [];
  let batch = [];
  let bytes = 0;
  for (const command of commands) {
    const size = commandBytes(command);
    if (batch.length && bytes + size > maxBytes) {
      batches.push(chainCommands(batch));
      batch = [];
      bytes = 0;
    }
    batch.push(command);
    bytes += size;
  }
  if (batch.length) batches.push(chainCommands(batch));
  return batches;
}
