// SPDX-License-Identifier: AGPL-3.0-only
import { RESUME_MARKER } from "./resume-marker.js";
// "Edit from here": the agent restarts just before a founder request, rewritten.
const clip = (text, max) => {
  const value = String(text || "").trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
};

const HEADER = `${RESUME_MARKER} The founder rewound your conversation. Resume your own work.`;

const founder = (message) => message?.direction === "in" && message.kind !== "agent" && message.kind !== "incident" && !message.pending;

// Latest matching founder request (date then text); null if the history no longer contains it.
export function cutBefore(messages, { at, text }) {
  const list = Array.isArray(messages) ? messages : [];
  const original = String(text || "").trim();
  const sameText = (message) => String(message.text || "").trim() === original;
  let index = list.findLastIndex((message) => founder(message) && at != null && String(message.at) === String(at) && sameText(message));
  if (index < 0 && original) index = list.findLastIndex((message) => founder(message) && sameText(message));
  return index < 0 ? null : { before: list.slice(0, index), original: list[index], dropped: list.length - index - 1 };
}

export function rewindPrompt({ before = [], original = "", text, name = "this agent", transcriptPath = null, gitStatus = "", maxRequests = 15 }) {
  const requests = before.filter(founder);
  const answer = before.filter((message) => message.direction === "out" && message.final !== false).at(-1);
  const lines = [
    HEADER,
    `You are still ${name}. The founder returned to an earlier request and rewrote it.`,
    "Everything after that request was removed from the conversation and is no longer an instruction. Files were not restored and still hold the later changes: check git status and git diff before acting. Undo an existing change only if the new request requires it, and say so.",
  ];
  if (requests.length) lines.push("", "Earlier founder requests, oldest first:", ...requests.slice(-maxRequests).map((message, index) => `${index + 1}. ${clip(message.text, 1200)}`));
  if (answer) lines.push("", "Your last final reply before this point:", clip(answer.text, 3000));
  if (String(gitStatus).trim()) lines.push("", "Current uncommitted changes:", clip(gitStatus, 2500));
  if (String(original).trim()) lines.push("", "Superseded request (for reference only; do not carry it out as written):", clip(original, 2000));
  if (transcriptPath) lines.push("", `Previous transcript (very long JSONL file; read excerpts only if a detail is missing): ${transcriptPath}`);
  lines.push("", "New founder request — handle this now:", String(text || "").trim());
  return lines.join("\n");
}
