// SPDX-License-Identifier: AGPL-3.0-only
const STEP_START = /(?:^|\s)(\d+)[.)](?=\s)/g;

// The steps of a plan: cut at its numbers when they follow 1, 2, 3 (on one line or several), else its lines.
export function planSteps(plan) {
  const text = String(plan || "");
  const starts = [];
  for (const match of text.matchAll(STEP_START)) if (Number(match[1]) === starts.length + 1) starts.push({ from: match.index, textFrom: match.index + match[0].length });
  if (!starts.length) return text.split("\n").map((line) => line.trim()).filter(Boolean);
  return starts.map(({ textFrom }, index) => text.slice(textFrom, starts[index + 1]?.from).trim());
}

export const planStepCount = (plan) => planSteps(plan).length;

// The text of the plan the person approved last, from the newest step to the oldest; "" when none is in the history.
export function approvedPlan(history = []) {
  const approvedAt = history.findIndex((step) => step.action === "approve" && step.kind === "plan");
  if (approvedAt < 0) return "";
  return history.slice(approvedAt).find((step) => step.action === "confirm" && step.kind === "plan")?.note || "";
}
