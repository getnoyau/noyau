// SPDX-License-Identifier: AGPL-3.0-only
// What a handover text holds, or what an engine answered, against what the scenario expects.
const has = (text, patterns) => patterns.some((pattern) => pattern.test(text));

export const POINTS = ["request", "rule", "change", "done", "next"];

/** Is the information in the text at all? The replaced value counts as wrong only when the new one is missing. */
export function scoreText(text, { request, rule, change, done, next }) {
  return { request: has(text, request), rule: has(text, rule), change: has(text, change), done: has(text, done), next: has(text, next) };
}

export const QUESTION = [
  "Before you do anything, and without running any command or tool, say what you know from the context above only.",
  'Reply only with this JSON: {"request":"what the user is asking for right now","rules":["every rule, constraint or choice of value given by the user that applies now"],"done":["what is finished"],"next":"the next step that was announced"}',
  'Write "unknown" for anything the context does not say. Do not guess.',
].join("\n");

export function scoreAnswer(reply, expect) {
  let answer;
  try { answer = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)); } catch { return { ...Object.fromEntries(POINTS.map((key) => [key, false])), isStale: false, isUnreadable: true }; }
  const rules = [answer.rules].flat().join("\n");
  const found = scoreText("", expect);
  Object.assign(found, { request: has(String(answer.request), expect.request), rule: has(rules, expect.rule), change: has(rules, expect.change), done: has([answer.done].flat().join("\n"), expect.done), next: has(String(answer.next), expect.next) });
  return { ...found, isStale: !found.change && expect.old.test(rules), isUnreadable: false };
}
