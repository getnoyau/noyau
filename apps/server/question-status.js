// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { normalizeQuestion } from "../../packages/shared/conversation-timeline.js";

const MAX_CACHE = 500;
const cache = new Map();

const SYSTEM_PROMPT = `You track the questions a coding agent asks its user.
For each entry, "question" is a sentence from the agent, "context" the passage where it appears and "replies" the messages the user sent afterwards (possibly empty).
- "answered": the user settled this question in one of their replies. A clear approval counts ("yes", "go ahead", "do both", "ok go", "no, drop it", or the same in any language), even misspelled, if it follows the question and does not obviously target another one.
- If several questions are open and the reply only addresses one, only that one is answered; "both" or "all" covers them all.
- "notQuestions": a sentence that expects no answer from the user: rhetorical, quoted, resolved by the agent itself, or content the agent writes or copies (video script, dialogue, post, hook, FAQ, quiz, interview questions, examples, text supplied by the user). Only a real wait for a decision or information from the user counts.
- An unrelated request is not an answer. When in doubt, do not classify the entry.
Reply only with JSON: {"answered":[{"id":"…","evidence":"exact excerpt from the reply"}],"notQuestions":["id"]}`;

// Sentences the classifier judged not to be questions, so the inbox and agent list stop flagging them too.
const MAX_VERDICTS = 2000;
const notQuestionVerdicts = new Set();
const pending = new Map();
const rememberNotQuestion = (question) => {
  if (notQuestionVerdicts.size >= MAX_VERDICTS) notQuestionVerdicts.delete(notQuestionVerdicts.values().next().value);
  notQuestionVerdicts.add(normalizeQuestion(question));
};
export const judgedNotQuestion = (question) => notQuestionVerdicts.has(normalizeQuestion(question));

// Fire-and-forget classification for the inbox: one call per set of questions at a time, failures leave them open.
export function classifyInBackground(questions, options = {}) {
  const items = (questions || []).filter((q) => q && !judgedNotQuestion(q.question));
  if (!items.length) return;
  const key = JSON.stringify(items.map((q) => q.id));
  if (pending.has(key)) return;
  pending.set(key, answeredQuestions(items, options).catch(() => []).finally(() => pending.delete(key)));
}

const normalize = (value) => String(value).toLocaleLowerCase("fr").replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

export async function answeredQuestions(questions, { examples = [], fetchImpl = fetch, url = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions", timeoutMs = 25000 } = {}) {
  const items = (Array.isArray(questions) ? questions : [])
    .filter((q) => typeof q?.id === "string" && typeof q?.question === "string" && Array.isArray(q?.replies))
    .slice(-30)
    .map((q) => ({ id: q.id.slice(0, 160), question: q.question.slice(0, 500), context: typeof q.context === "string" ? q.context.slice(0, 700) : "", replies: q.replies.slice(0, 12).map((reply) => String(reply).slice(0, 3000)) }));
  if (!items.length) return [];
  const learned = (Array.isArray(examples) ? examples : []).filter((text) => typeof text === "string").slice(-20).map((text) => text.slice(0, 300));
  const system = learned.length ? `${SYSTEM_PROMPT}\nSentences the user has already flagged as not being questions for them; classify similar sentences in "notQuestions":\n${learned.map((text) => `- ${text}`).join("\n")}` : SYSTEM_PROMPT;
  const hash = crypto.createHash("sha256").update(JSON.stringify([items, learned])).digest("hex");
  if (cache.has(hash)) return cache.get(hash);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "auto", messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(items) }] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return [];
    const json = await response.json();
    const raw = String(json?.choices?.[0]?.message?.content || "");
    const answer = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    const allowed = new Map(items.map((item) => [item.id, item]));
    const answered = (Array.isArray(answer.answered) ? answer.answered : [])
      .filter((entry) => {
        const evidence = normalize(entry?.evidence || "");
        return evidence.length >= 2 && allowed.get(entry?.id)?.replies.some((reply) => normalize(reply).includes(evidence));
      })
      .map((entry) => entry.id);
    const closed = (Array.isArray(answer.notQuestions) ? answer.notQuestions : []).filter((id) => allowed.has(id));
    for (const id of closed) rememberNotQuestion(allowed.get(id).question);
    const result = [...new Set([...answered, ...closed])];
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(hash, result);
    return result;
  } catch {
    // Unknown stays open: a wrongly closed question is the failure this tracking exists to prevent.
    return [];
  }
}
