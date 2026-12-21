// SPDX-License-Identifier: AGPL-3.0-only
// Plans: a request broken into parts, each with its scope, dependencies and engine, ordered before dispatch.
import crypto from "node:crypto";

export const MAX_PARTS = 12;
export const PART_STATES = ["pending", "running", "review", "done", "failed", "skipped"];
const TITLE_CHARS = 120;
const SCOPE_CHARS = 4000;
const ID = /^p[a-z0-9]{1,15}$/;

const clean = (value, max) => String(value ?? "").replace(/[ \t]+/g, " ").trim().slice(0, max);
const fail = (code, message, extra = {}) => Object.assign(new Error(message), { statusCode: 400, code, ...extra });
export const partId = () => `p${crypto.randomBytes(4).toString("hex")}`;

function titleFrom(scope) {
  const first = clean(scope.split(/\n|(?<=[.!?])\s/)[0], TITLE_CHARS).replace(/[.:;,]+$/, "");
  return first.length > 70 ? `${first.slice(0, 69).trimEnd()}…` : first;
}

// Keeps what the person edited, drops anything unknown; dependencies only point at earlier-declared or later parts of the same plan.
export function normalizeParts(input, { keepState = false } = {}) {
  if (!Array.isArray(input)) throw fail("plan-parts-required", "A plan needs at least one part.");
  const raw = input.slice(0, MAX_PARTS);
  const ids = new Set();
  const parts = raw.map((item) => {
    const scope = clean(item?.scope, SCOPE_CHARS).replace(/ ?\n ?/g, "\n");
    const title = clean(item?.title, TITLE_CHARS) || titleFrom(scope);
    if (!title) throw fail("plan-part-empty", "Each part needs a title or a scope.");
    let id = ID.test(String(item?.id || "")) ? item.id : partId();
    while (ids.has(id)) id = partId();
    ids.add(id);
    const part = {
      id, title, scope: scope || title,
      dependsOn: Array.isArray(item?.dependsOn) ? [...new Set(item.dependsOn.map(String))] : [],
      engine: clean(item?.engine, 40) || null,
      model: clean(item?.model, 80) || null,
    };
    if (keepState) Object.assign(part, stateFields(item));
    return part;
  });
  for (const part of parts) part.dependsOn = part.dependsOn.filter((dep) => dep !== part.id && ids.has(dep));
  if (!parts.length) throw fail("plan-parts-required", "A plan needs at least one part.");
  dependencyOrder(parts);
  return parts;
}

function stateFields(item) {
  return {
    state: PART_STATES.includes(item?.state) ? item.state : "pending",
    todoId: item?.todoId || null,
    sessionId: item?.sessionId || null,
    attempts: Number.isInteger(item?.attempts) ? item.attempts : 0,
    startedAt: item?.startedAt || null,
    finishedAt: item?.finishedAt || null,
    error: item?.error || null,
    history: Array.isArray(item?.history) ? item.history.slice(-10) : [],
  };
}

// Kahn's algorithm, stable on the declared order. A cycle is refused with the parts that form it.
export function dependencyOrder(parts) {
  const remaining = new Map(parts.map((part) => [part.id, new Set(part.dependsOn)]));
  const order = [];
  while (remaining.size) {
    const next = parts.find((part) => remaining.has(part.id) && [...remaining.get(part.id)].every((dep) => !remaining.has(dep)));
    if (!next) throw fail("plan-cycle", "These parts depend on each other in a loop.", { parts: [...remaining.keys()] });
    order.push(next);
    remaining.delete(next.id);
  }
  return order;
}

// Parts whose dependencies all landed. A failed or skipped dependency blocks its dependents.
export function readyParts(parts) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  return dependencyOrder(parts).filter((part) => part.state === "pending" && part.dependsOn.every((dep) => byId.get(dep)?.state === "done"));
}

export function blockedParts(parts) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const blocked = new Set();
  for (const part of dependencyOrder(parts)) {
    if (part.state !== "pending") continue;
    if (part.dependsOn.some((dep) => ["failed", "skipped"].includes(byId.get(dep)?.state) || blocked.has(dep))) blocked.add(part.id);
  }
  return blocked;
}

const ORDER_WORDS = /^(then|after that|afterwards|next|finally|once (?:that|done)|puis|ensuite|après|enfin|une fois|luego|después|danach|anschließend|zuletzt)\b[\s,:]*/i;
const BULLET = /^\s*(?:[-*•]|\d+[.)]|[a-z][.)])\s+/i;

// Without a local model: bullets or numbered lines, otherwise sentences. Order words chain a part to the previous one.
export function heuristicSplit(text) {
  const source = String(text || "").trim();
  if (!source) return [];
  const lines = source.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const bullets = lines.filter((line) => BULLET.test(line));
  let pieces;
  if (bullets.length >= 2) pieces = bullets.map((line) => line.replace(BULLET, ""));
  else {
    pieces = source.replace(/\s+/g, " ").split(/(?<=[.!?;])\s+|\s+(?=(?:then|puis|ensuite|luego|danach)\b)/i).map((piece) => piece.trim()).filter((piece) => piece.replace(/[.!?;]/g, "").trim().length > 3);
  }
  if (pieces.length > MAX_PARTS) pieces = [...pieces.slice(0, MAX_PARTS - 1), pieces.slice(MAX_PARTS - 1).join(" ")];
  const parts = [];
  for (const piece of pieces) {
    const chained = ORDER_WORDS.test(piece);
    const scope = piece.replace(ORDER_WORDS, "");
    const body = scope.charAt(0).toUpperCase() + scope.slice(1);
    parts.push({ id: partId(), title: titleFrom(body), scope: body, dependsOn: chained && parts.length ? [parts.at(-1).id] : [] });
  }
  return parts;
}

// The local model answers JSON: {"parts":[{"title","scope","dependsOn":[indexes]}]}. Anything unusable returns null.
export function parseModelPlan(reply) {
  const match = String(reply || "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  let value;
  try { value = JSON.parse(match[0]); } catch { return null; }
  const list = Array.isArray(value?.parts) ? value.parts.slice(0, MAX_PARTS) : null;
  if (!list?.length) return null;
  const ids = list.map(() => partId());
  const parts = list.map((item, index) => ({
    id: ids[index],
    title: clean(item?.title, TITLE_CHARS),
    scope: clean(item?.scope || item?.title, SCOPE_CHARS),
    dependsOn: (Array.isArray(item?.dependsOn) ? item.dependsOn : []).map((dep) => ids[Number(dep) - 1] ?? ids[Number(dep)]).filter((dep) => dep && dep !== ids[index]),
  })).filter((part) => part.scope);
  if (!parts.length) return null;
  try { return normalizeParts(parts); } catch { return null; }
}

export const PLANNER_PROMPT = "Split the user's job into 2 to 8 parts an AI coding agent can each finish alone. Reply with JSON only: {\"parts\":[{\"title\":\"short imperative title\",\"scope\":\"what to do and what done means\",\"dependsOn\":[numbers of earlier parts it needs, starting at 1]}]}. Keep the user's language.";

const HEAVY = /\b(refactor|architecture|migrat|security|auth|database|schema|performance|concurren|algorithm|sécurité|base de données|migration|architektur|seguridad)\w*/i;

// Heavy parts go to the engine with the most quota left; light ones too, unless a lighter engine is roomier.
export function suggestEngine(part, engines) {
  const usable = engines.filter((engine) => engine.available);
  if (!usable.length) return null;
  const heavy = HEAVY.test(`${part.title} ${part.scope}`) || part.scope.length > 600;
  const ranked = [...usable].sort((a, b) => (b.remainingPercent ?? 0) - (a.remainingPercent ?? 0));
  const pick = heavy ? ranked.find((engine) => engine.id === "claude" || engine.id === "codex") || ranked[0] : ranked[0];
  return { engine: pick.id, model: heavy ? pick.heavyModel || null : null };
}

export function withSuggestedEngines(parts, engines) {
  return parts.map((part) => (part.engine ? part : { ...part, ...(suggestEngine(part, engines) || { engine: null, model: null }) }));
}

// Each agent gets the job, its own part and what earlier parts produced, so it never redoes them.
export function partPrompt(plan, part) {
  const byId = new Map(plan.parts.map((item) => [item.id, item]));
  const index = plan.parts.indexOf(part) + 1;
  const deps = part.dependsOn.map((dep) => byId.get(dep)).filter(Boolean);
  return [
    `Part ${index} of ${plan.parts.length} of the plan "${plan.title}".`,
    `Overall job: ${plan.request}`,
    deps.length ? `Already done before you: ${deps.map((dep) => `"${dep.title}"${dep.branch ? ` (branch ${dep.branch})` : ""}`).join(", ")}.` : null,
    part.error ? `A previous attempt failed: ${part.error}. Take a different approach.` : null,
    `Your part: ${part.title}`,
    part.scope !== part.title ? part.scope : null,
    "Do only this part. When it is finished and verified, move its board task to review. Never set it to done: the founder or a merged pull request does.",
  ].filter(Boolean).join("\n\n");
}
