// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
const LAST_PER_ROLE = 10;
const MAX_REPLIES = 8;
// A request left unanswered this long belongs to an earlier turn that merged several messages.
const STALE_REQUEST_MS = 30 * 60 * 1000;
const APPROVAL = /^\s*(?:oui|ouais|yes|yep|ok|okay|d'?accord|dac|vas[- ]?y|go|fais|non|no|nope|laisse|valid[eé]|parfait|c'?est bon)\b/i;
const COVERS_ALL = /\b(?:(?:les|aux|des) (?:deux|2)|tout|toutes?|tous|the two|both|all)\b/i;

// Neither another agent nor Noyau's own checks answer for the person.
const isUserMessage = (message) => message.direction === "in" && !message.kind?.includes("agent") && message.kind !== "incident";
const clipReply = (value) => {
  const text = String(value || "");
  return text.length > 3000 ? `${text.slice(0, 1500)} … ${text.slice(-1500)}` : text;
};

export const normalizeQuestion = (value) => String(value || "").toLocaleLowerCase("fr").replace(/[’`]/g, "'").replace(/[«»“”"*_]/g, "").replace(/\s+/g, " ").trim();

// A "?" inside « … » or “ … ” belongs to a quoted title or remark, not to a question for the founder.
const insideQuote = (before) => (before.match(/«/g) || []).length > (before.match(/»/g) || []).length || (before.match(/“/g) || []).length > (before.match(/”/g) || []).length || (before.match(/"/g) || []).length % 2 === 1;

// Lines of a script, dialogue or table the agent wrote: their questions are content, not something asked of the founder.
const LABEL = String.raw`^\s*(?:[-*•]\s*)?(?:\*\*)?`;
const LABEL_END = String.raw`(?:\*\*)?\s*(?:\([^)]*\))?\s*[:—–](?:\*\*)?\s`;
const CONTENT_LINES = [
  /^\s*(?:>|#{1,6}\s|\|)/,
  /^\s*[[(]?\d{1,2}:\d{2}/,
  /^\s*\[[^\]]{1,40}\]/,
  new RegExp(`${LABEL}(?:voix[- ]off|narrat\\w*|plan \\d+|sc[eè]ne \\d+|hook|intro|outro|speaker ?\\d*|interviewer)${LABEL_END}`, "i"),
];
// "PR : …" or "NB : …" alone is the agent talking; several capitalised speaker labels make a script.
const SPEAKER = new RegExp(`${LABEL}[A-ZÀ-Ý][A-ZÀ-Ý'’ -]{2,30}${LABEL_END}`);

// echoes: what the founder wrote before, normalized; a question copied from it (pasted script, prompt) is theirs, not the agent's.
export function extractQuestions(text, { ignored = null, echoes = "" } = {}) {
  const value = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    // A link's label is a title the agent cites, such as a source "Do hashtags work?", not a question for the founder.
    .replace(/!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  const lines = value.split(/\n/);
  const script = lines.filter((line) => SPEAKER.test(line)).length >= 2;
  return lines
    .filter((line) => !CONTENT_LINES.some((pattern) => pattern.test(line)) && !(script && SPEAKER.test(line)))
    .flatMap((line) => [...line.matchAll(/[^?]{3,}\?/g)].filter((match) => !insideQuote(line.slice(0, match.index + match[0].length))).map(([chunk]) => {
      const sentence = chunk.split(/(?<=[.!:;])\s+/).pop();
      return sentence.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/\*\*/g, "").trim();
    }))
    .filter((question) => question.length >= 5 && question.length <= 500 && !ignored?.has(normalizeQuestion(question)) && !echoed(question, echoes))
    .slice(0, 12);
}

const echoed = (question, echoes) => {
  if (!echoes) return false;
  const key = normalizeQuestion(question).replace(/[?!.…\s]+$/, "");
  return key.length >= 12 && echoes.includes(key);
};

// The founder's own words before a given message, for the echo check.
export const echoesBefore = (messages, index) => normalizeQuestion(messages.slice(0, index).filter((m) => m.direction === "in").slice(-6).map((m) => String(m.text || "").slice(0, 20000)).join("\n"));

// The paragraph around a question, so the classifier can tell a script or an example list from a real ask.
export function questionContext(text, question) {
  const paragraphs = String(text || "").split(/\n\s*\n/);
  const at = paragraphs.findIndex((p) => p.includes(question.slice(0, 40)));
  if (at < 0) return "";
  return paragraphs.slice(Math.max(0, at - 1), at + 1).join("\n\n").slice(-700);
}

export function quoteReply(question, answer) {
  return `> ${question}\n\n${answer}`;
}

export function splitQuote(text) {
  const match = String(text || "").match(/^((?:> .*\n?)+)\n*([\s\S]*)$/);
  return match ? { quotes: match[1].trim().split("\n").map((line) => line.slice(2)), body: match[2] } : { quotes: [], body: String(text || "") };
}

const NOT_YES_NO = /\b(?:quel|quelle|quels|quelles|lequel|laquelle|lesquels|lesquelles|comment|pourquoi|combien|où|quand|qui|quoi|what|which|how|why|where|when|who)\b/i;

// Offers one-click answers only where they mean something: "A ou B ?" or "lequel ?" needs words.
// "Qu'est-ce que", "que veux-tu" ask for words, unlike "est-ce que".
const OPEN_QUE = /(?:\bqu['’]est-ce\b|^\s*(?:et\s+)?que\b|\bqu['’](?:est|y a)\b)/i;

export function isYesNoQuestion(question) {
  return !NOT_YES_NO.test(question) && !OPEN_QUE.test(question) && !/\s(?:ou|or)\s/i.test(question);
}

export function conversationQuestions(messages, { ignored = null } = {}) {
  const recent = new Set(messages.filter((m) => m.direction === "out").slice(-LAST_PER_ROLE).map((m) => m.stableId));
  return messages.flatMap((message, index) => {
    if (message.direction !== "out" || !recent.has(message.stableId)) return [];
    const replies = messages.slice(index + 1).filter(isUserMessage).slice(0, MAX_REPLIES).map((m) => clipReply(m.text));
    // Ids are numbered before filtering so flagging one question never renumbers its neighbours.
    return extractQuestions(message.text, { echoes: echoesBefore(messages, index) }).map((question, n) => ({ id: `${message.stableId}#${n}`, messageId: message.stableId, question, context: questionContext(message.text, question), replies })).filter((q) => !ignored?.has(normalizeQuestion(q.question)));
  });
}

// Works without the LLM: a direct approval settles a lone question, or all of them if it says so.
export function obviouslyAnsweredIds(messages) {
  const questions = conversationQuestions(messages);
  const answered = [];
  for (const [index, message] of messages.entries()) {
    if (message.direction !== "out") continue;
    const own = questions.filter((q) => q.messageId === message.stableId);
    if (!own.length) continue;
    // A reply quoting a question settles that one, whenever it comes, and says nothing about the others.
    const quoted = new Set(messages.slice(index + 1).filter(isUserMessage).flatMap((m) => splitQuote(m.text).quotes));
    answered.push(...own.filter((q) => quoted.has(q.question)).map((q) => q.id));
    const next = messages.slice(index + 1).find((m) => m.direction === "out" || isUserMessage(m));
    if (!next || next.direction === "out") continue;
    const reply = String(next.text || "");
    if (splitQuote(reply).quotes.length) continue;
    if (!APPROVAL.test(reply) && !(COVERS_ALL.test(reply) && reply.length < 200)) continue;
    if (own.length === 1 || COVERS_ALL.test(reply)) answered.push(...own.map((q) => q.id));
  }
  return answered;
}

// Only a finished turn answers a request, and one reply answers one request while the agent still works.
function workingRequestIds(messages, { working, now }) {
  // A message only enters the transcript when the agent takes it: a final answer therefore settles
  // everything before it (two messages sent during a turn often get a single answer).
  const backlog = [];
  for (const message of messages) {
    if (isUserMessage(message)) {
      if (!message.queuedItem) backlog.push(message);
    } else if (message.direction === "out" && message.final !== false) {
      backlog.length = 0;
    }
  }
  const freshPending = (m) => Boolean(m.pending) && (!Number.isFinite(Date.parse(m.at)) || now - Date.parse(m.at) < 120_000);
  if (!working) return new Set(backlog.filter(freshPending).map((m) => m.stableId));
  const lastReplyAt = Math.max(0, ...messages.filter((m) => m.direction === "out" && m.final !== false).map((m) => Date.parse(m.at) || 0));
  const latestAt = Math.max(0, ...messages.map((m) => Date.parse(m.at) || 0));
  return new Set(backlog.filter((m) => {
    if (freshPending(m)) return true;
    const at = Date.parse(m.at);
    if (!Number.isFinite(at)) return true;
    if (latestAt > 0 && latestAt - at > STALE_REQUEST_MS) return false;
    return lastReplyAt === 0 || at >= lastReplyAt;
  }).map((m) => m.stableId));
}

export function buildConversationTimeline(messages, { answeredIds = [], working = false, now = Date.now(), ignored = null, limitPerRole = LAST_PER_ROLE } = {}) {
  const answered = new Set([...answeredIds, ...obviouslyAnsweredIds(messages)]);
  const open = conversationQuestions(messages, { ignored }).filter((q) => !answered.has(q.id));
  const inFlight = workingRequestIds(messages, { working, now });
  // Progress notes fill the conversation, not the summary: only those since the last final answer stay.
  const lastFinal = messages.findLastIndex((m) => m.direction === "out" && m.final !== false);
  const visible = messages.filter((m, index) => (m.direction === "out" && (m.final !== false || index > lastFinal || extractQuestions(m.text, { ignored }).length)) || isUserMessage(m));
  const lastIds = (direction) => visible.filter((m) => m.direction === direction).slice(-limitPerRole).map((m) => m.stableId);
  const shown = new Set([...lastIds("in"), ...lastIds("out")]);
  return visible.filter((m) => shown.has(m.stableId)).map((message) => {
    const questions = open.filter((q) => q.messageId === message.stableId).map((q) => q.question);
    const status = message.direction === "in"
      ? (inFlight.has(message.stableId) ? "working" : "done")
      : (questions.length ? "question" : message.final === false ? "progress" : "done");
    return { ...message, role: message.direction === "in" ? "user" : "assistant", status, questions };
  });
}
