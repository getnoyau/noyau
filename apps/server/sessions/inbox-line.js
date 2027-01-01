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
export const FRAME_CHARS = 120;
const CLOSING_CHARS = 200;

/** How a transcript proves that this message was joined. @param {string} id */
export const messageMark = (id) => `noyau-message ${id}`;

/** @param {{ messages: { id: string, text: string }[], left: number }} box */
export function hookContext({ messages, left }) {
  const joined = messages.map((message) => `[${messageMark(message.id)}] From another agent, not from the user:\n${message.text}`);
  if (left) joined.push(`${left} more message(s) waiting. Read them with: ${COMMAND}`);
  return joined.join("\n\n");
}

export const HOOK_TEXT_BUDGET = HOOK_MAX_CHARS - CLOSING_CHARS;
