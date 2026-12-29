// SPDX-License-Identifier: AGPL-3.0-only
// Which notes leave by themselves, and which never do.
import assert from "node:assert/strict";
import test from "node:test";
import { isProgressText, outdatedNotes, progressSubject, PROGRESS_MAX_ACTIVE, tidyCandidates } from "./progress-notes.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const note = (id, text, hoursAgo = 1, over = {}) => ({ id, text, after: "", author: "Atlas", inferred: false, createdAt: new Date(NOW - hoursAgo * HOUR).toISOString(), ...over });
const ids = (records) => records.map((record) => record.id);

test("dated lines and lines about a commit or a branch are progress, in English and in French", () => {
  for (const text of [
    "2026-12-28 19:25: batch sent to the integrator.",
    "28/12 : lot 2 en attente du feu vert.",
    "Lot N étape 2 poussée sur agent/notes en 671eeba, en attente de validation.",
    "feat/site-premium merged into main; worktree removed.",
    "2026-12-28: agents asleep, do not wake them before the fix.",
  ]) assert.equal(isProgressText(text), true, text);
});

test("rules, decisions, know-how and documents are not progress, even with a date or a commit", () => {
  for (const text of [
    "24/11 : JAMAIS d'e-mail aux projets listés.",
    "2026-12-28: founder said YES to one-press takeover.",
    "25/11 : API publique abandonnée par le fondateur, revert 661987980 poussé.",
    "2026-12-07: Fondateur : textes simples et courts.",
    "18/11 livré en file (commit 4950c89ec). Piège : la planche doit être écrite avant le rendu.",
    "2026-12-28: Rule: never kill by pattern on the Mac.",
    "The gate does not detect an outdated signature: run the check first.",
    "Do not push on fix/e2e-webkit-1, the integrator has it ready.",
    "## Next steps\n- 2026-12-28 merge feat/x",
    `2026-12-28 ${"detail ".repeat(300)}`,
    "",
  ]) assert.equal(isProgressText(text), false, text.slice(0, 80));
});

test("the subject of a line is its branch or its task", () => {
  assert.equal(progressSubject("2026-12-28 Feat/Tidy pushed"), "feat/tidy");
  assert.equal(progressSubject("28/12 *19A0 waits"), "*19a0");
  assert.equal(progressSubject("28/12 lot 2"), null);
});

test("a progress line leaves once a newer one says the same subject, or after a day", () => {
  const records = [
    note("old", "27/12 : lot 1 envoyé.", 30),
    note("first", "28/12 : feat/tidy poussée.", 5),
    note("other", "28/12 : feat/other poussée.", 4),
    note("second", "28/12 : feat/tidy fusionnée.", 3),
    note("latest", "28/12 : lot 2 envoyé.", 1),
  ];
  assert.deepEqual(ids(outdatedNotes(records, { now: NOW })), ["old", "first"]);
});

test("only the newest lines of a busy day stay", () => {
  const records = Array.from({ length: 20 }, (_, index) => note(`n${index}`, `28/12 : étape ${index} faite.`, 20 - index));
  assert.deepEqual(ids(outdatedNotes(records, { now: NOW })), ids(records.slice(0, 20 - PROGRESS_MAX_ACTIVE)));
});

test("the last line stays until the work card is newer: an agent resumed later knows where it stopped", () => {
  const records = [note("before", "20/12 : lot 1 envoyé.", 220), note("last", "20/12 : lot 2 envoyé.", 200)];
  assert.deepEqual(ids(outdatedNotes(records, { now: NOW })), ["before"]);
  assert.deepEqual(ids(outdatedNotes(records, { now: NOW, workAt: new Date(NOW - 300 * HOUR).toISOString() })), ["before"]);
  assert.deepEqual(ids(outdatedNotes(records, { now: NOW, workAt: new Date(NOW - HOUR).toISOString() })), ["before", "last"]);
});

test("a note a person kept, one without a known author, a rule and a lasting fact never move by themselves", () => {
  const text = "01/12 : lot 1 envoyé.";
  const records = [
    note("kept", text, 600, { isKept: true }),
    note("unknown", text, 600, { author: null }),
    note("inferred", text, 600, { author: null, inferred: true, createdAt: null }),
    note("rule", "01/12 : jamais de mise en ligne le vendredi.", 600),
    note("fact", "The test server only starts with Node 22.", 600),
    note("latest", "29/12 : lot 9 envoyé.", 1),
  ];
  assert.deepEqual(outdatedNotes(records, { now: NOW }), []);
  // "Tidy up" may offer the ones of an unknown author, since a person looks at the list. Never the kept ones.
  assert.deepEqual(ids(tidyCandidates(records)), ["unknown", "inferred", "latest"]);
});
