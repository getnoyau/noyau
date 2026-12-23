// SPDX-License-Identifier: AGPL-3.0-only
// Controls named by the text they show, as the accessibility tree lists them.
const SIGN_IN = /^(?:sign[ -]?in|log[ -]?in|se connecter|connexion|anmelden|iniciar sesi[oó]n)\b/i;
const MAX_LISTED = 12;
const MAX_SHOWN = 150;
const flat = (text) => String(text || "").replace(/\s+/g, " ").trim().toLowerCase();

// 3 the same text, 2 begins with it ("New Window   Ctrl+N"), 1 holds it, 0 no match.
export function rankOf(control, name) {
  const wanted = flat(name);
  const label = flat(control.label);
  if (!wanted || !label) return 0;
  if (label === wanted) return 3;
  if (label.startsWith(wanted)) return 2;
  return label.includes(wanted) ? 1 : 0;
}

export function controlsNamed(controls, name, tags = null) {
  return controls.filter((control) => (!tags || tags.has(control.tag)) && rankOf(control, name) > 0).sort((a, b) => rankOf(b, name) - rankOf(a, name));
}

// Signing in to an account takes the founder's approval, whichever way its button is pressed.
export const isSignIn = (control, controls) => SIGN_IN.test(String(control.label || "").trim()) && controls.some((item) => item.type === "password");

export const labelsSeen = (controls) => controls.map((control) => control.label).filter(Boolean).slice(0, MAX_LISTED).join(" | ");

// What the agent is given to read: a busy window would fill its memory. The others can still be clicked by their text.
export function shownPage(page) {
  const total = page.controls?.length || 0;
  if (total <= MAX_SHOWN) return page;
  const cut = `Only the first ${MAX_SHOWN} of ${total} controls are listed, from the top: click the others by the text they show.`;
  return { ...page, controls: page.controls.slice(0, MAX_SHOWN), note: page.note ? `${page.note} ${cut}` : cut };
}
