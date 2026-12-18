// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Formatting of a CLI menu (permission or question) for the conversation card.
const ACCEPT = /^(yes|oui|allow|approve|proceed|accept|autoriser|continuer)\b/i;
const ALWAYS = /(don'?t ask again|always|for this session|toujours|ne plus demander|for all|every)/i;
const REJECT = /^(no|non|deny|reject|refuser|cancel|annuler|abort)\b/i;

export function optionTone(label) {
  const text = String(label || "").trim();
  if (REJECT.test(text)) return "reject";
  if (ACCEPT.test(text)) return ALWAYS.test(text) ? "always" : "accept";
  return "";
}

const ASKED = /(?:do you want|would you like|allow |voulez-vous|veux-tu|autoriser|proceed)[^?]*\?/giu;

// Separates the question ("Do you want to proceed?"...) from the rest, often the command or file concerned.
export function splitQuestion(question) {
  const text = String(question || "").trim();
  const asked = [...text.matchAll(ASKED)].pop() || [...text.matchAll(/(?:^|[.!:]\s)([^.!:?]*\?)/gu)].pop();
  if (!asked) return { title: text, context: "" };
  const phrase = asked[1] || asked[0];
  const start = asked.index + asked[0].length - phrase.length;
  const context = `${text.slice(0, start)} ${text.slice(asked.index + asked[0].length)}`.replace(/\s+/gu, " ").trim();
  return { title: phrase.trim(), context };
}

export function describePrompt(prompt) {
  const options = (prompt?.options || []).map((option) => ({ ...option, tone: option.freeText ? "" : optionTone(option.label) }));
  const approval = !prompt?.multi && options.some((option) => option.tone === "accept") && options.some((option) => option.tone === "reject" || /\bno\b|non/i.test(option.label));
  const { title, context } = approval ? splitQuestion(prompt?.question) : { title: String(prompt?.question || ""), context: "" };
  return { kind: approval ? "approval" : "question", title, context, options };
}
