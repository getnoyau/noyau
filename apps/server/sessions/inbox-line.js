// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The one line typed to an agent that has messages in its inbox, and what its prompt hook joins to it. No message text
// is ever typed: the hook, or the command the line names, gives it.
import path from "node:path";
import { fileURLToPath } from "node:url";

const COMMAND = `node ${path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "noyau-agent.mjs")} inbox`;

export const WAKE_PREFIX = "Noyau: you have messages.";
export const WAKE_LINE = `${WAKE_PREFIX} If they do not come with this line, run: ${COMMAND}`;
/** Claude keeps only a preview of a hook context over 10,000 characters: a message is joined whole or not at all. */
export const HOOK_MAX_CHARS = 9_000;
/** What frames each message, and the closing line, beside its text. */
export const FRAME_CHARS = 180;
const CLOSING_CHARS = 200;
export const HOOK_TEXT_BUDGET = HOOK_MAX_CHARS - CLOSING_CHARS;
/**
 * What one run of the command may print, in bytes: a longer output is cut, and what is cut is not read. Claude Code keeps
 * 30,000 characters; Codex can keep 10,000 bytes, taking out the middle (seen with codex-cli 0.180.0).
 * @param {string} [assistant]
 */
export const inboxMaxBytes = (assistant) => (assistant === "claude" || assistant === "claude-design" ? 25_000 : 8_000);
/** @param {string} text */
export const framedBytes = (text) => Buffer.byteLength(text) + FRAME_CHARS;

/** One message as the hook joins it and the command prints it. The end line shows it is there whole.
 * @param {{ id: string, text: string }} message */
export const messageText = ({ id, text }) => `[noyau-message ${id}] From another agent, not from the user:\n${text}\n[end noyau-message ${id}]`;

/** @param {{ messages: { id: string, text: string }[], left: number }} box */
export function hookContext({ messages, left }) {
  const joined = messages.map(messageText);
  if (left) joined.push(`${left} more message(s) waiting. Read them with: ${COMMAND}`);
  return joined.join("\n\n");
}

const WHOLE = /\[noyau-message ([\w-]+)\] From another agent, not from the user:\n([\s\S]*?)\n\[end noyau-message \1\]/g;
const WAKE = /^Noyau: you have messages\. If they do not come with this line, run: node .*noyau-agent\.mjs inbox$/;

/** The typed line itself, wherever Noyau runs from: nobody said it. @param {string} text */
export const isWakeLine = (text) => WAKE.test(String(text || "").trim());

const blocks = (content) => (Array.isArray(content) ? content.map((block) => (typeof block === "string" ? block : block?.text || "")).join("\n") : typeof content === "string" ? content : "");

/** What a command printed, in one transcript entry of Claude or Codex. */
function commandOutputs(entry) {
  const payload = entry.payload || entry;
  if (["function_call_output", "custom_tool_call_output"].includes(payload.type)) {
    // Codex puts its own lines above what the command printed.
    return [blocks(payload.output?.content ?? payload.output).replace(/^[\s\S]*?\nOutput:\n/, "")];
  }
  const content = entry.type === "user" ? entry.message?.content : null;
  return Array.isArray(content) ? content.filter((block) => block?.type === "tool_result").map((block) => blocks(block.content)) : [];
}

/**
 * The messages a transcript entry shows whole: the context Claude attached (not the hook's raw output), or the output
 * of the inbox command. A file that quotes the format does not start with it.
 * @returns {{ id: string, text: string }[]}
 */
export function joinedMessages(entry) {
  const context = entry?.type === "attachment" && entry.attachment?.type === "hook_additional_context" ? [entry.attachment.content].flat() : [];
  const printed = commandOutputs(entry || {}).filter((text) => text.startsWith("[noyau-message "));
  return [...context, ...printed].flatMap((text) => [...String(text).matchAll(WHOLE)].map(([, id, body]) => ({ id, text: body })));
}
