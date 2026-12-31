// SPDX-License-Identifier: AGPL-3.0-only
// Keys a page shows (API keys, client secrets, tokens) never reach the agent that reads it: they are masked in what `read`
// answers, and `save-secret` sends them from the page to the vault. A person watching the browser still sees them.
export const MASK = "[secret hidden: use save-secret]";

// Shapes that are always a secret, by the prefix their service gives them.
const KNOWN = [
  /\b(?:sk|rk|zrk|zk|whsec|npm|gh[opsur]|github_pat|glpat|shp[a-z]{2}|dop_v1|hf|re)[_-][A-Za-z0-9_-]{16,}/g,
  /\bAIza[\w-]{30,}/g, /\bAQ\.[\w-]{20,}/g, /\bAQ[\w-]{80,}/g, /\bGOCSPX-[\w-]{20,}/g, /\bya29\.[\w-]{20,}/g, /\bEA[A-Z][A-Za-z0-9]{40,}/g, /\bIG(?:AA|QV)[\w-]{40,}/g, /\bTHAA[\w-]{40,}/g,
  /\bWPL_AP\d\.[\w.=-]{12,}/g, /\bxox[a-z]-[\w-]{16,}/g, /\bAAAA[A-Za-z0-9%]{60,}/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
];
// Any other long random value counts only next to words that announce one.
const ANNOUNCED = /(?:\b|_)(?:api[ _-]?key|secret|token|password|cl[eé] api|clave api)\b[^\n]{0,60}(?:\n[^\n]{0,60}){0,2}?[\s:=]([A-Za-z0-9_+/=-]{20,})(?![\w./-])/gi;
const isRandom = (value) => /\d/.test(value) && /[A-Za-z]/.test(value) && !/^[a-z]+(?:[-_][a-z0-9]+)+$/i.test(value);

// An agent that creates a key sees pages full of secrets whose names are not known in advance: for it, every long random value of
// a text is one, whatever is around it. Words, permission names and page names (a-word-2026) are not random.
const LONG = /[\w+/=%~-]{20,}/g;
const WORDS = /^[a-z]+(?:[-_/](?:[a-z]+|\d+|[a-z\d]{1,3}))*$/;
const longRandoms = (text) => [...String(text || "").matchAll(LONG)].map(([value]) => value).filter((value) => /[A-Za-z]/.test(value) && (/\d/.test(value) || /[a-z][A-Z]/.test(value)) && !WORDS.test(value));
const creators = new Set();
export function setCreatesKey(sessionId, isCreating) { if (isCreating) creators.add(sessionId); else creators.delete(sessionId); }
// Where the agent finds what to act on: an identifier there is no secret by itself, only a key already seen or recognised is.
const TARGETS = /^(?:id|\w+Id|selector|href|url|site|target|origin)$/;

// Keys seen or saved in the browser of an agent, by its session id: they stay masked for it, whatever their shape and wherever
// they come back (another page, an error that lists the controls).
const known = new Map();
const idOf = (session) => session?.sessionId || session;

export function rememberSecret(session, value) {
  if (String(value).length < 8) return;
  known.set(idOf(session), new Set([...(known.get(idOf(session)) || []), String(value)]));
}

// The code of a sign-in, typed for an agent: short, so it is hidden only while it can still be used.
const CODE_MASK = "[code hidden]";
const CODE_MS = 30 * 60_000;
const codes = new Map();
export function rememberCode(session, code, now = Date.now()) {
  codes.set(idOf(session), [...codesOf(session, now), { pattern: new RegExp(`(?<!\\d)${[...String(code)].join("[ -]?")}(?!\\d)`, "g"), untilMs: now + CODE_MS }]);
}
const codesOf = (session, now = Date.now()) => (codes.get(idOf(session)) || []).filter(({ untilMs }) => now < untilMs);

const NOT_A_KEY = "What was read there is not a key (a key has no space, accent or special sign): nothing was saved. Name the field that holds the key, as read shows it.";
const WRONG_KEY = "What was read there does not look like a key of this service: nothing was saved. Name the field that holds the key, as read shows it.";

// An app password as Google shows it: four groups or more of four small letters or digits, one space apart, often a
// non-breaking one. No title, label or sentence is written that way.
const GROUPED = /^[a-z0-9]{4}(?:[ \u00a0\u202f][a-z0-9]{4}){3,}$/;

// A value save-secret took from a page, before it goes to the vault: a window title or a label must never be kept as a key.
// shape: the service's own format, when it has one. isFromField: false when nothing says the value came from a field.
// -> the value to save: a password shown in groups goes without its spaces.
export function checkedKey(session, value, { shape = null, isFromField = true } = {}) {
  const refuse = (message) => Object.assign(new Error(message), { statusCode: 409 });
  if (!shape && GROUPED.test(value)) {
    const joined = value.replace(/\s/g, "");
    // Both spellings stay masked: the page still shows the one with spaces.
    for (const spelling of [value, joined]) rememberSecret(session, spelling);
    return joined;
  }
  if (!/^[\x21-\x7e]+$/.test(value)) throw refuse(NOT_A_KEY);
  rememberSecret(session, value);
  if (shape && !shape.test(value)) throw refuse(WRONG_KEY);
  if (!isFromField && !shape && !(value.length >= 8 && /\d/.test(value)) && !shownSecrets(value).includes(value)) throw refuse(NOT_A_KEY);
  return value;
}

// A page just read, before anything is made of it. Gives it back.
export function noteShown(session, page) {
  const find = creators.has(idOf(session)) ? (text) => [...shownSecrets(text), ...longRandoms(text)] : shownSecrets;
  for (const value of [page?.title, page?.text, ...(page?.unplaced || []), ...(page?.controls || []).map((control) => control.label)].flatMap(find)) rememberSecret(session, value);
  return page;
}

export const showsSecret = (page) => [page?.text, ...(page?.controls || []).map((control) => control.label)].some((text) => shownSecrets(text).length > 0);

export function shownSecrets(text) {
  const found = new Set();
  for (const pattern of KNOWN) for (const [value] of String(text || "").matchAll(pattern)) found.add(value);
  for (const [, value] of String(text || "").matchAll(ANNOUNCED)) if (isRandom(value)) found.add(value);
  // The same key matched by two rules, one of them on a part of it, is one key.
  return [...found].filter((value) => ![...found].some((other) => other !== value && other.includes(value)));
}

const LABEL_CUT = 24;
const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function maskWith(text, values) {
  let out = String(text ?? "");
  for (const value of values) {
    out = out.split(value).join(MASK);
    // Labels and messages are cut short: the start of a key is still a key.
    if (value.length > LABEL_CUT && out.includes(value.slice(0, LABEL_CUT))) out = out.replace(new RegExp(`${escaped(value.slice(0, LABEL_CUT))}[\\w+/=.-]*…?`, "g"), MASK);
  }
  return out;
}

export const maskText = (text, more = []) => maskWith(text, [...more, ...shownSecrets(text)].sort((a, b) => b.length - a.length));

/**
 * Everything the browser or screen routes answer to an agent goes through here, errors included: one place, so that a new
 * message cannot bring a key back.
 * @template T
 * @param {any} session its session id, or the browser session
 * @param {T} answer
 * @returns {T}
 */
export function maskForAgent(session, answer) {
  const values = [...(known.get(idOf(session)) || [])];
  const isCreator = creators.has(idOf(session));
  const typedCodes = codesOf(session);
  const withoutCodes = (text) => typedCodes.reduce((out, { pattern }) => out.replace(pattern, CODE_MASK), text);
  const clean = (value, name = "") => {
    if (typeof value === "string") return withoutCodes(maskText(value, isCreator && !TARGETS.test(name) ? [...values, ...longRandoms(value)] : values));
    if (Array.isArray(value)) return value.map((item) => clean(item, name));
    if (typeof value?.toJSON === "function") return clean(value.toJSON(), name);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item, key)]));
    return value;
  };
  return clean(answer);
}

// An error on its way to an agent, and to the server log; its status and code stay.
export function maskError(session, error) {
  if (error instanceof Error) {
    const stack = maskForAgent(session, error.stack || "");
    error.message = maskForAgent(session, error.message);
    error.stack = stack;
  }
  return error;
}

// A page as `read` answers it, with every key masked in its texts, labels, links and selectors.
export function maskPage(session, page) {
  if (!page || typeof page !== "object") return page;
  noteShown(session, page);
  const masked = maskForAgent(session, { ...page });
  // A selector made of the key itself cannot be used: the position stands in for it.
  masked.controls = (page.controls || []).map((control, index) => ({ ...masked.controls[index], selector: masked.controls[index].selector === control.selector ? control.selector : "" }));
  return masked;
}

// The address a vault entry keeps: a query or a fragment can hold a token.
export function plainAddress(value) {
  try { const { origin, pathname } = new URL(String(value || "")); return maskText(origin + pathname); } catch { return ""; }
}

// The one key a page shows, for save-secret without a selector. shape: what the wanted key looks like, when a page shows others too.
export function onlySecret(page, shape = null) {
  const labels = (page?.controls || []).map((control) => control.label).filter((label) => String(label || "").length < 80);
  const shown = [...new Set([...shownSecrets(page?.text), ...labels.flatMap((label) => shownSecrets(label))])];
  const fitting = shape ? shown.filter((value) => shape.test(value)) : [];
  const found = fitting.length ? fitting : shown;
  if (found.length === 1) return found[0];
  throw Object.assign(new Error(found.length
    ? "This page shows several keys: name the one to save with --selector <css>."
    : "No key is visible in the text of this page. If it is in a field, give the field with --selector <css>."), { statusCode: found.length ? 409 : 404 });
}
