// SPDX-License-Identifier: AGPL-3.0-only
// Agents use notes as a log ("batch sent at 19:25", a commit that no longer exists). These lines say where the work stood, not what
// stays true: they leave the notes by themselves, for the archive, where the search still finds them. Decided by rules, without a model.

const DAY = 24 * 60 * 60 * 1000;
export const PROGRESS_MAX_AGE_MS = DAY;
// An agent can write ninety lines in a day: only the newest stay, about what a launch excerpt can show.
export const PROGRESS_MAX_ACTIVE = 8;
// A longer note, or one with headings, is a document: only a person moves it.
const PROGRESS_MAX_CHARS = 1500;

const DATE = String.raw`(?:20\d\d-\d\d-\d\d|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)`;
const DATE_AT_START = new RegExp(String.raw`^\W*(?:[\p{L}·' -]{1,30}\s)?${DATE}(?!\d)`, "u");
const COMMIT = /(?<![\w#-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?!\w)/;
const BRANCH = /(?<![\w/.-])(?:feat|fix|chore|docs|test|refactor|perf|agent|integrate|release|hotfix)\/[a-z0-9][\w.-]*\w/i;
const TASK = /(?<!\w)(?:#[0-9a-f]{6}|\*[0-9A-Z]{4}|[A-Z]{2,5}-\d{1,5})(?!\w)/;
// Something happened or is awaited. Words that also describe how things are ("live", "ready", "signed", "next") prove nothing.
const EVENT = /(?<![\p{L}])(?:pushed|merged|sent|delivered|deployed|published|shipped|reported|released|committed|rebased|reviewed|approved|accepted|done|finished|closed|removed|deleted|passed|waiting|awaiting|in progress|pouss[ée]e?s?|push[ée]e?s?|livr[ée]e?s?|envoy[ée]e?s?|d[ée]ploy[ée]e?s?|publi[ée]e?s?|fusionn[ée]e?s?|int[ée]gr[ée]e?s?|termin[ée]e?s?|fini[es]?|faite?s?|corrig[ée]e?s?|signal[ée]e?s?|supprim[ée]e?s?|valid[ée]e?s?|en cours|en attente|attente)(?![\p{L}])/giu;
// Without a date, one such word is too weak: a how-to can say "copy it until it is approved".
const MIN_EVENTS = 2;
// "MAC HELPER: …" titles a subject kept up to date, not a line of a log.
const LABEL = /^\W*\p{Lu}[\p{Lu}\d '’&/()-]{2,40}:/u;
// A lasting rule, a refusal or a choice: such a line stays, even when it also gives a date or a commit.
const RULE = new RegExp(String.raw`(?<![\p{L}])(?:${[
  "never|always|must(?:n't| not)?|forbidden|rule|constraints?|decision|decided|pitfall|gotcha",
  "founder(?:'s)? (?:wants|said|says|refuse[sd]?|prefers|chose|choice|decided|decisions?)|founder\\s*[:=)]|founder-approved|by the founder",
  "jamais|toujours|interdit(?:e|s|es)?|r[èe]gle|contraintes?|d[ée]cision|d[ée]cid[ée]e?s?|obligatoires?|abandonn[ée]e?s?|pi[èe]ges?|uniquement",
  "fondat(?:eur|rice) (?:veut|dit|refuse|pr[ée]f[èe]re|d[ée]cide|a (?:dit|refus[ée]|choisi|d[ée]cid[ée]))|fondat(?:eur|rice)\\s*[:=)]|(?:par|d[ée]cisions?|stop) (?:le |la )?fondat(?:eur|rice)",
].join("|")})(?![\p{L}])`, "iu");
// Often a passing instruction ("do not wake them before the fix"): it protects a line only when that line is not dated.
const CAUTION = /(?<![\p{L}])(?:do not|don't|(?<!-)only|not allowed|rules|decisions|chosen|ne (?:pas|plus)|r[èe]gles|consignes?|d[ée]cisions|choisie?s?)(?![\p{L}])/iu;

/** A line about where the work stood on a day, never a rule or a decision. */
export function isProgressText(text) {
  const value = String(text || "").trim();
  if (!value || value.length > PROGRESS_MAX_CHARS || /^#{1,6}\s/m.test(value) || RULE.test(value)) return false;
  if (DATE_AT_START.test(value)) return true;
  if (LABEL.test(value) || CAUTION.test(value) || !(COMMIT.test(value) || BRANCH.test(value))) return false;
  return new Set(value.toLowerCase().match(EVENT)).size >= MIN_EVENTS;
}

/** The branch or the task a line is about, or null. */
export function progressSubject(text) {
  const value = String(text || "");
  return (BRANCH.exec(value)?.[0] || TASK.exec(value)?.[0] || "").toLowerCase() || null;
}

// isKept: a person wrote, edited, pinned or brought back this note. No known author: it may be a person's.
const mayMoveAlone = (record) => Boolean(record.author) && !record.isKept && !record.inferred && isProgressText(record.text);

/**
 * The notes that archive themselves now: an agent's progress lines with a newer one on the same subject, older than a day, or
 * beyond the newest few.
 * The latest one stays until the work card is newer, so that an agent resumed later knows where it stopped.
 */
export function outdatedNotes(records, { now = Date.now(), workAt = null } = {}) {
  const lines = records.filter(mayMoveAlone);
  const latest = lines.at(-1);
  const seen = new Set();
  const current = lines.toReversed().filter((record) => {
    const subject = progressSubject(record.text);
    if (subject && seen.has(subject)) return false;
    seen.add(subject);
    return true;
  }).slice(0, PROGRESS_MAX_ACTIVE);
  return lines.filter((record) => {
    const at = Date.parse(record.createdAt);
    if (!Number.isFinite(at)) return false;
    const isOld = now - at > PROGRESS_MAX_AGE_MS;
    return record === latest ? isOld && Date.parse(workAt) > at : isOld || !current.includes(record);
  });
}

/** What a person is offered to archive: every progress line, whatever its age or author, except those a person kept. */
export const tidyCandidates = (records) => records.filter((record) => !record.isKept && isProgressText(record.text));
