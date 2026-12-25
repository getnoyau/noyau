// SPDX-License-Identifier: AGPL-3.0-only
// Keys a page shows (API keys, client secrets, tokens) never reach the agent that reads it: they are masked in what `read`
// answers, and `save-secret` sends them from the page to the vault. A person watching the browser still sees them.
export const MASK = "[secret hidden: use save-secret]";

// Shapes that are always a secret, by the prefix their service gives them.
const KNOWN = [
  /\b(?:sk|rk|zrk|zk|whsec|npm|gh[opsur]|github_pat|glpat|shp[a-z]{2}|dop_v1|hf|re)[_-][A-Za-z0-9_-]{16,}/g,
  /\bAIza[\w-]{30,}/g, /\bAQ\.[\w-]{20,}/g, /\bGOCSPX-[\w-]{20,}/g, /\bya29\.[\w-]{20,}/g, /\bEAA[A-Za-z0-9]{40,}/g, /\bIG(?:AA|QV)[\w-]{40,}/g,
  /\bWPL_AP\d\.[\w.=-]{12,}/g, /\bxox[a-z]-[\w-]{16,}/g, /\bAAAA[A-Za-z0-9%]{60,}/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
];
// Any other long random value counts only next to words that announce one.
const ANNOUNCED = /\b(?:api[ _-]?key|secret|token|password|cl[eé] api|clave api)\b[^\n]{0,60}(?:\n[^\n]{0,60}){0,2}?[\s:=]([A-Za-z0-9_+/=-]{20,})(?![\w./-])/gi;
const isRandom = (value) => /\d/.test(value) && /[A-Za-z]/.test(value) && !/^[a-z]+(?:[-_][a-z0-9]+)+$/i.test(value);

const captured = new WeakMap();

// A value saved from this browser stays masked in it, whatever its shape.
export function rememberSecret(session, value) {
  if (String(value).length < 8) return;
  captured.set(session, new Set([...(captured.get(session) || []), String(value)]));
}

export function shownSecrets(text) {
  const found = new Set();
  for (const pattern of KNOWN) for (const [value] of String(text || "").matchAll(pattern)) found.add(value);
  for (const [, value] of String(text || "").matchAll(ANNOUNCED)) if (isRandom(value)) found.add(value);
  // The same key matched by two rules, one of them on a part of it, is one key.
  return [...found].filter((value) => ![...found].some((other) => other !== value && other.includes(value)));
}

function maskWith(text, values) {
  let out = String(text ?? "");
  for (const value of values) out = out.split(value).join(MASK);
  return out;
}

export const maskText = (text, more = []) => maskWith(text, [...more, ...shownSecrets(text)].sort((a, b) => b.length - a.length));

const LABEL_CUT = 24;

// A page as `read` answers it, with every key masked in its texts, labels, links and selectors.
export function maskPage(session, page) {
  if (!page || typeof page !== "object") return page;
  const values = [...(captured.get(session) || []), ...shownSecrets(page.text)];
  // Labels are cut short by the reader: the start of a key is still a key.
  const starts = values.filter((value) => value.length > LABEL_CUT).map((value) => value.slice(0, LABEL_CUT));
  const clean = (text) => {
    if (typeof text !== "string") return text;
    const masked = maskText(text, values);
    return starts.some((start) => masked.includes(start)) ? MASK : masked;
  };
  return {
    ...page, title: clean(page.title), text: clean(page.text), ...(page.url === undefined ? {} : { url: clean(page.url) }),
    controls: (page.controls || []).map((control) => {
      const selector = clean(control.selector);
      // A selector made of the key itself cannot be used: the position stands in for it.
      return { ...control, label: clean(control.label), href: clean(control.href), selector: selector === control.selector ? selector : "" };
    }),
  };
}

// The one key a page shows, for save-secret without a selector.
export function onlySecret(page) {
  const labels = (page?.controls || []).map((control) => control.label).filter((label) => String(label || "").length < 80);
  const found = [...new Set([...shownSecrets(page?.text), ...labels.flatMap((label) => shownSecrets(label))])];
  if (found.length === 1) return found[0];
  throw Object.assign(new Error(found.length
    ? "This page shows several keys: name the one to save with --selector <css>."
    : "No key is visible in the text of this page. If it is in a field, give the field with --selector <css>."), { statusCode: found.length ? 409 : 404 });
}
