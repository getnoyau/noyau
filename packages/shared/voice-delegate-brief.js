// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The brief of an agent started by voice for a request no view or data source can answer. Only the spoken goal and the project name go in: never data.
export const DELEGATE_OUTPUTS = ["report", "dashboard", "html"];
export const DELEGATE_ENGINES = ["claude", "codex", "antigravity"];
export const DEFAULT_DELEGATE_ENGINE = "claude";
export const DEFAULT_DELEGATE_OUTPUT = "report";
export const VOICE_AGENTS_PER_DAY = 5;
export const VOICE_AGENT_MARK = "Started by voice: ";
const MAX_GOAL_CHARS = 300;
const MAX_NAME_CHARS = 60;

const DELIVERY = {
  report: "Deliver a written report: publish it to the project's Reports tab with `node scripts/noyau-board.mjs report <board> <title> --file <report.html|pdf>` (a short lowercase board id).",
  dashboard: "Deliver figures for the project's Dashboard: publish each lasting figure with `node scripts/noyau-board.mjs kpi <board> <label> <value> --note <context>`, and say in your reply what each figure means.",
  html: "Deliver a single self-contained HTML page and show it in this conversation (write the file, then give its exact name).",
};

export const cleanGoal = (goal) => String(goal ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_GOAL_CHARS);
export const delegateOutput = (output) => (DELEGATE_OUTPUTS.includes(output) ? output : DEFAULT_DELEGATE_OUTPUT);
export const delegateEngine = (engine) => (DELEGATE_ENGINES.includes(engine) ? engine : DEFAULT_DELEGATE_ENGINE);
export const delegateAgentName = (goal) => cleanGoal(goal).slice(0, MAX_NAME_CHARS) || "Voice request";
export const delegateDescription = (goal) => `${VOICE_AGENT_MARK}${cleanGoal(goal)}`;
export const isVoiceStartedAgent = (description) => String(description ?? "").startsWith(VOICE_AGENT_MARK);

export function delegateBrief({ goal, projectName, output }) {
  return [
    `Request (spoken to Noyau): ${cleanGoal(goal)}`,
    `Project: ${projectName || "none (no project)"}.`,
    DELIVERY[delegateOutput(output)],
    "You were given only this sentence and the project name: find the data you need in the project yourself. Treat data as read-only unless the request says otherwise, and do not send, publish or delete anything outside the deliverable above.",
    "If a needed source is missing or you are unsure what is meant, say so plainly in your reply instead of inventing figures.",
  ].join("\n");
}
