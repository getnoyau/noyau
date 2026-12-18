// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { engineEntry, GENERIC_ENGINES } from "../engine-registry.js";

const ASSISTANT_LABELS = {
  codex: "Codex",
  claude: "Claude",
  "claude-design": "Claude Design",
  antigravity: "Antigravity",
  shell: "Terminal",
  ...Object.fromEntries(GENERIC_ENGINES.map((id) => [id, engineEntry(id).label])),
};
const ICON_ASSISTANTS = ["codex", "claude", "shell", "antigravity"];
// An agent out of quota answers with its limit message instead of the recap it was asked for.
export const QUOTA_REPLY = /usage limit|limite d'utilisation|rate limit|individual quota reached|resource_exhausted|quota (atteint|reached|exceeded|depasse|dépassé)|try again (at|in)|upgrade (to pro|your subscription)|plan limit|out of credits/i;
const MIN_RECAP_CHARS = 40;

export function assistantLabel(assistant) {
  return ASSISTANT_LABELS[assistant] || assistant;
}

export function assistantIcon(assistant) {
  if (assistant === "claude-design") return "/agents/claude.png";
  return ICON_ASSISTANTS.includes(assistant) ? `/agents/${assistant}.png` : null;
}

// A recap worth showing: long enough and not a quota message.
export function usableRecap(message) {
  const text = String(message || "").trim();
  if (text.length < MIN_RECAP_CHARS || QUOTA_REPLY.test(text)) return null;
  return text;
}
