// SPDX-License-Identifier: AGPL-3.0-only
const clean = (value) => String(value || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 70);
export function agentAlertIdentity(projectName, agentName) {
  const project = clean(projectName); const agent = clean(agentName);
  if (!agent) return project || "Noyau Agent";
  if (!project || project.toLocaleLowerCase("en") === agent.toLocaleLowerCase("en")) return agent;
  return `${project} · ${agent}`;
}
export function agentAlertTitle(projectName, agentName) { return clean(projectName) || clean(agentName) || "Noyau Agent"; }
export function agentAlertBody(type, agentName) { const agent = clean(agentName) || "The agent"; return `${agent} ${type === "waiting" ? "is waiting for your reply." : type === "approval" ? "is waiting for your approval." : "finished replying."}`; }
