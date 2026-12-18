// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
const clean = (value) => String(value || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 70);
export function agentAlertIdentity(projectName, agentName) {
  const project = clean(projectName); const agent = clean(agentName);
  if (!agent) return project || "Noyau Agent";
  if (!project || project.toLocaleLowerCase("en") === agent.toLocaleLowerCase("en")) return agent;
  return `${project} · ${agent}`;
}
export function agentAlertTitle(projectName, agentName) { return clean(projectName) || clean(agentName) || "Noyau Agent"; }
export function agentAlertBody(type, agentName) { const agent = clean(agentName) || "The agent"; return `${agent} ${type === "waiting" ? "is waiting for your reply." : type === "approval" ? "is waiting for your approval." : "finished replying."}`; }

const EXCERPT_CHARS = 220;
// Plain text of an agent message for an alert: no markdown, code blocks or links, cut on a word.
export function alertExcerpt(text, max = EXCERPT_CHARS) {
  const plain = String(text || "")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

// Claude's "Claude needs your permission…" names the engine, not which agent asks: put the agent's name in its place.
export function attentionExcerpt(message, agentName) {
  const excerpt = alertExcerpt(message); const agent = clean(agentName);
  return agent ? excerpt.replace(/^Claude(?= )/, agent) : excerpt;
}

// What a waiting agent asks: a permission (tool use) or a question.
export function attentionAsk(notificationType) { return notificationType === "permission_prompt" ? "approval" : "question"; }
