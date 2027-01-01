// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Moments: the few times a playbook needs the person, each done in one sitting. Everything else is an agent's.
// A step of a moment may carry values an agent prepares (step.prepare), ready to copy or already in the link the person opens.
const ID = /^[a-z0-9][a-zA-Z0-9-]{0,63}$/;
const list = (value) => (Array.isArray(value) ? value : []);
const isFinished = (state) => ["done", "skipped"].includes(state);
export const MOST_MOMENTS = 2;
// Past this length browsers and sites cut or refuse a link: the text is then only on the clipboard.
const LINK_CHARS_MAX = 3500;
const VALUE_CHARS_MAX = 20_000;

function validatePrepare(book, step, ids) {
  const where = `${book.id}/${step.id}: prepare`;
  const fields = list(step.prepare.fields);
  const known = new Set();
  for (const field of fields) {
    if (!ID.test(field.id || "") || known.has(field.id)) throw new Error(`${where} has a bad or duplicate field ${field.id}`);
    if (!field.label?.en) throw new Error(`${where}.${field.id} needs an en label`);
    if (!ids.has(field.from)) throw new Error(`${where}.${field.id} comes from unknown step ${field.from}`);
    if (field.pattern !== undefined) new RegExp(field.pattern);
    known.add(field.id);
  }
  const { clipboard, answer, link, file } = step.prepare;
  for (const id of [clipboard, answer?.field].filter(Boolean)) if (!known.has(id)) throw new Error(`${where} names unknown field ${id}`);
  if (answer && !answer.label?.en) throw new Error(`${where}.answer needs an en label`);
  if (file && !/^\.noyau\/[\w./-]+\.png$/.test(file)) throw new Error(`${where}.file must be a PNG under .noyau/`);
  if (!link) return;
  if (!/^https:\/\/[a-z0-9.-]+\//.test(link.base || "")) throw new Error(`${where}.link needs an https base`);
  const named = [...Object.values(link.params || {}), ...[...link.base.matchAll(/\{(\w+)\}/g)].map((match) => match[1])];
  for (const id of named) if (!known.has(id)) throw new Error(`${where}.link names unknown field ${id}`);
}

// keptByDefault: the steps the recommended answers leave. None of them may ask the person anything outside a moment.
export function validateMoments(book, ids, keptByDefault) {
  for (const step of list(book.steps)) {
    if (step.prepare !== undefined) validatePrepare(book, step, ids);
    if (step.later !== undefined && step.kind !== "founder") throw new Error(`${book.id}/${step.id}: later is for a step of the person`);
  }
  if (book.moments === undefined) return;
  const moments = list(book.moments);
  if (!moments.length || moments.length > MOST_MOMENTS) throw new Error(`${book.id}: 1 to ${MOST_MOMENTS} moments`);
  const taken = new Set();
  for (const moment of moments) {
    if (!ID.test(moment.id || "") || !moment.title?.en || !moment.detail?.en) throw new Error(`${book.id}: a moment needs id, title and detail`);
    if (!ids.has(moment.step) || taken.has(moment.step)) throw new Error(`${book.id}/${moment.id}: unknown or repeated step ${moment.step}`);
    taken.add(moment.step);
  }
  const stray = keptByDefault.find((step) => !taken.has(step.id) && !step.later && (["founder", "manual"].includes(step.kind) || ["approve", "manual"].includes(step.gate)));
  if (stray) throw new Error(`${book.id}/${stray.id}: asks the person something outside the moments`);
}

export const hasMoments = (book) => list(book?.moments).length > 0;

/** Values an agent's step still owes the person: { step, field }. */
export function missingValues(steps, run, fromId = null) {
  return steps.flatMap((step) => (isFinished(run.steps?.[step.id]?.state) ? [] : list(step.prepare?.fields)
    .filter((field) => (!fromId || field.from === fromId) && !list(run.steps?.[step.id]?.prepared?.[field.id]).length)
    .map((field) => ({ step: step.id, field }))));
}

// What an agent gives for one step, checked against the recipe. Throws with the reason.
export function cleanPrepared(step, input) {
  const fields = new Map(list(step.prepare?.fields).map((field) => [field.id, field]));
  const entries = Object.entries(input && typeof input === "object" ? input : {});
  if (!fields.size) throw new Error(`The step "${step.id}" takes no value.`);
  if (!entries.length) throw new Error(`Give at least one value: ${[...fields.keys()].join(", ")}.`);
  return Object.fromEntries(entries.map(([id, given]) => {
    const field = fields.get(id);
    if (!field) throw new Error(`Unknown value "${id}". This step takes: ${[...fields.keys()].join(", ")}.`);
    const values = [given].flat().map((value) => String(value ?? "").trim()).filter(Boolean);
    if (!values.length) throw new Error(`"${id}" is empty.`);
    if (values.length > (field.many || 1)) throw new Error(`"${id}" takes ${field.many || 1} value(s) at most.`);
    for (const value of values) {
      if (value.length > (field.max || VALUE_CHARS_MAX)) throw new Error(`"${id}" is ${value.length} characters long: ${field.max || VALUE_CHARS_MAX} at most.`);
      if (field.pattern && !new RegExp(field.pattern).test(value)) throw new Error(`"${value}" is not a valid ${id}: it must match ${field.pattern}.`);
    }
    return [id, values];
  }));
}

/** The address the person opens: the recipe's own site, filled with the prepared values. */
export function openLink(step, prepared = {}) {
  const link = step.prepare?.link;
  if (!link) return step.url || null;
  const valueOf = (id) => list(prepared?.[id])[0] || "";
  const names = [...link.base.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  if (names.some((id) => !valueOf(id))) return step.url || null;
  const base = link.base.replace(/\{(\w+)\}/g, (_match, id) => encodeURIComponent(valueOf(id)));
  let url = base;
  for (const [name, id] of Object.entries(link.params || {})) {
    if (!valueOf(id)) continue;
    const next = `${url}${url.includes("?") ? "&" : "?"}${name}=${encodeURIComponent(valueOf(id))}`;
    if (next.length <= LINK_CHARS_MAX) url = next;
  }
  return url;
}

// steps: those of the run view, with their state. isReady false: an agent still prepares it.
export function momentsView(book, steps) {
  return list(book.moments).flatMap((moment) => {
    const step = steps.find((item) => item.id === moment.step);
    if (!step) return [];
    const isDone = isFinished(step.state);
    const isOwed = list(step.prepare?.fields).some((field) => !list(step.prepared?.[field.id]).length);
    return [{ id: moment.id, step: step.id, title: moment.title, detail: moment.detail, duration: moment.duration || null,
      hand: step.owner === "founder" ? "person" : "agent", isDone, isReady: !isDone && step.owner === "founder" && step.ready && !isOwed }];
  });
}
