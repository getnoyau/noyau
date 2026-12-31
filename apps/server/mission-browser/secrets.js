// SPDX-License-Identifier: AGPL-3.0-only
// Secrets made in the mission browser: generated server-side, typed into the page and stored in the project vault
// without ever reaching the agent, which only learns the entry name.
import crypto from "node:crypto";

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!#$%&*+-=?@_";
const ALL = LOWER + UPPER + DIGITS + SYMBOLS;
export const DEFAULT_PASSWORD_LENGTH = 20;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 64;
const ENTRY_NAME = /^[A-Za-z0-9][\w .@:+-]{0,79}$/;
const MAX_FIELD_CHARS = 300;
const MAX_NOTES_CHARS = 5000;
const MAX_CODES_CHARS = 4000;

const pick = (alphabet) => alphabet[crypto.randomInt(alphabet.length)];

// Every class at least once (sign-up forms often demand it), then shuffled.
export function generatePassword(length = DEFAULT_PASSWORD_LENGTH) {
  const size = Math.max(MIN_PASSWORD_LENGTH, Math.min(MAX_PASSWORD_LENGTH, Math.round(Number(length)) || DEFAULT_PASSWORD_LENGTH));
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < size) chars.push(pick(ALL));
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]];
  }
  return chars.join("");
}

export function validEntryName(name) {
  return ENTRY_NAME.test(String(name || ""));
}

const clean = (value, maxChars) => String(value ?? "").trim().slice(0, maxChars);

// One credential shape for the browser, playbooks and imports: vault entry fields plus named secret values.
export function credentialEntry({ name, username, email, url, notes, password, totp, recoveryCodes }) {
  const values = {};
  if (password) values.password = String(password);
  if (clean(email, MAX_FIELD_CHARS)) values.email = clean(email, MAX_FIELD_CHARS);
  if (clean(totp, MAX_FIELD_CHARS)) values.totp = clean(totp, MAX_FIELD_CHARS);
  if (clean(recoveryCodes, MAX_CODES_CHARS)) values["recovery codes"] = clean(recoveryCodes, MAX_CODES_CHARS);
  return {
    service: clean(name, 80),
    username: clean(username, MAX_FIELD_CHARS) || clean(email, MAX_FIELD_CHARS),
    url: clean(url, 500),
    notes: String(notes ?? "").slice(0, MAX_NOTES_CHARS),
    values,
  };
}

const MAX_DRAFT_NOTE_CHARS = 2000;

// The "Save to vault" draft a fill-secret leaves for the user (mission browser or lent Chrome tab); null for a bad name.
export function vaultDraft({ name, username, email, url, notes, hasPassword, pageUrl = "", now = Date.now() }) {
  const entryName = String(name || "").trim();
  if (!validEntryName(entryName)) return null;
  return { id: `draft-${now.toString(36)}`, name: entryName, username: clean(username, MAX_FIELD_CHARS), email: clean(email, MAX_FIELD_CHARS), url: clean(url, MAX_FIELD_CHARS) || pageUrl, notes: String(notes ?? "").slice(0, MAX_DRAFT_NOTE_CHARS), hasPassword: Boolean(hasPassword), atMs: now };
}

export const NOT_A_PASSWORD_FIELD = "This is not a password field, so nothing was typed: only an e-mail, a user name or a phone number goes in a text field, any other vault value in a password field. Read the page again and name its password field, or hand over with ask.";
// Where the code of a sign-in may go: a box of one line. In a comment, a message or a search, the agent could publish it.
export const CODE_FIELD = 'input:is(:not([type]),[type="text"],[type="tel"],[type="number"],[type="password"]):not([role="searchbox"],[role="combobox"])';
export const NOT_A_CODE_FIELD = "A code goes in a field of one line only, never in a text area, an editor or a search: nothing was typed. Read the page again and name the code's own field, or put it in your one request to the owner.";
// The same, as a screen driver names the focused field (focusedField in screen-control/drivers/README.md).
export const CODE_FIELD_KINDS = new Set(["line", "number", "password"]);
export const CODE_FIELD_UNSEEN = "On the real screen Noyau cannot tell a code field from a comment box in this browser, so nothing was typed. Put the code in your one request to the owner.";
export const BAD_ENTRY_NAME = "Give the vault entry a name: letters, digits, spaces and . _ @ : + - (80 at most).";
