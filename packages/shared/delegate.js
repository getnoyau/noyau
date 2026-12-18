// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
const HEADER = "[Delegation]";
const REQUEST_MARK = "Founder's request:\n";
const LEGACY_HEADER = "[Délégation]";
const LEGACY_REQUEST_MARK = "Demande du fondateur :\n";

export function delegateMessage(request) {
  return [
    `${HEADER} The founder wants this request handled by a new dedicated Noyau agent, not by you.`,
    "Create this agent now with the Noyau inter-agent tool (noyau-agent-create skill or scripts/noyau-agent.mjs create), in the same project; do not use an internal subagent, the founder must see it in Noyau.",
    "Give it a short name and a self-contained brief: the request as-is, useful context from your conversation, and what you already ruled out. If it modifies code in a repository where others work, ask it to use a git worktree. Ask it to report back to you via inter-agent message when done.",
    "Do not do the work yourself. Reply in one sentence with the name of the created agent, then review its report when it arrives.",
    "",
    `${REQUEST_MARK}${request}`,
  ].join("\n");
}

// Only the founder's words are shown; the instructions around them are for the receiving agent.
export function parseDelegate(text) {
  const value = String(text ?? "");
  for (const [header, marker] of [[HEADER, REQUEST_MARK], [LEGACY_HEADER, LEGACY_REQUEST_MARK]]) {
    const mark = value.startsWith(header) ? value.indexOf(marker) : -1;
    if (mark >= 0) return { delegated: true, text: value.slice(mark + marker.length) };
  }
  return { delegated: false, text: value };
}
