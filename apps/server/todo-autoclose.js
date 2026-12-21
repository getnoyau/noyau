// SPDX-License-Identifier: AGPL-3.0-only
import { titleTokens } from "./task-lifecycle.js";

const MAX_CANDIDATES = 30;
const CANDIDATE_AGE_MS = 30 * 24 * 3600 * 1000;

const SYSTEM_PROMPT = `A coding agent just finished its turn. Here is its final reply and the project's open tasks.
List only the tasks that this reply explicitly declares delivered (fixed, deployed, done, in production).
A task merely mentioned, partially done, blocked, or where the agent asks a question stays open. When in doubt, do not list it.
Reply only in JSON: {"done":[{"id":"…","evidence":"exact excerpt from the reply"}]}`;

const normalize = (value) => String(value).toLocaleLowerCase("fr").replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

const touchedAt = (todo) => Date.parse(todo.activityAt || "") || Date.parse(todo.createdAt || "") || 0;

// Open tasks of the project not already waiting for the founder, most recently touched first.
export function autoCloseCandidates(todos, projectId, now = Date.now()) {
  return (todos || [])
    .filter((todo) => todo.projectId === projectId && todo.status !== "done" && todo.status !== "review" && !todo.completed && !todo.proposal && now - touchedAt(todo) < CANDIDATE_AGE_MS)
    .sort((a, b) => touchedAt(b) - touchedAt(a))
    .slice(0, MAX_CANDIDATES);
}

// "Delivered" in the four languages of the app, on text without accents.
const COMPLETION = /\b(?:done|fix(?:ed|es)|finished|complet(?:ed|e)|delivered|deployed|merged|shipped|released|implemented|resolved|added|removed|updated|pushed|live|(?:in|en) prod(?:uction|uccion)?|termine\w*|corrig[ei]\w*|livre\w*|deploye\w*|fusionne\w*|resolue?s?|ajoute\w*|supprime\w*|publie\w*|pousse\w*|fait(?:e|s|es)?|fini\w*|en ligne|hecho|terminad\w+|corregid\w+|entregad\w+|desplegad\w+|completad\w+|resuelt\w+|erledigt|fertig|behoben|abgeschlossen|ausgeliefert|umgesetzt)\b/;
const MIN_WORD_CHARS = 3;
const MIN_SHARED_WORDS = 2;
const plain = (value) => String(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// Tasks worth a model call: linked to this agent, or named (two words of the title) on a line that declares something delivered.
export function likelyFinished(todos, reply) {
  const delivered = String(reply || "").split("\n").filter((line) => COMPLETION.test(plain(line))).map((line) => new Set(titleTokens(line)));
  if (!delivered.length) return [];
  return todos.filter((todo) => {
    if (todo.sessionId) return true;
    const title = [...new Set(titleTokens(todo.text))].filter((word) => word.length >= MIN_WORD_CHARS && !COMPLETION.test(word));
    const enough = Math.min(MIN_SHARED_WORDS, title.length);
    return enough > 0 && delivered.some((words) => title.filter((word) => words.has(word)).length >= enough);
  });
}

// Returns { id, evidence } only when the quoted evidence really is in the reply.
export async function finishedTodos({ todos, reply, fetchImpl = fetch, url = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions", timeoutMs = 60000 }) {
  const text = String(reply || "").slice(0, 8000);
  const likely = likelyFinished(todos || [], text);
  if (!likely.length) return [];
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "auto",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify({ reponse: text, taches: likely.map(({ id, text: title }) => ({ id, texte: String(title).slice(0, 300) })) }) },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) return [];
  const json = await response.json();
  const raw = String(json?.choices?.[0]?.message?.content || "");
  const answer = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  const allowed = new Set(likely.map((todo) => todo.id));
  const haystack = normalize(text);
  return (Array.isArray(answer.done) ? answer.done : [])
    .filter((entry) => allowed.has(entry?.id) && normalize(entry?.evidence || "").length >= 4 && haystack.includes(normalize(entry.evidence)))
    .map((entry) => ({ id: entry.id, evidence: String(entry.evidence).slice(0, 160) }));
}
