// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { setupOf } from "../../../../server/comments/setup-state.js";
import { reasonText } from "./setup-text.js";

const NOW = Date.parse("2026-12-28T09:00:00Z");
const OLD = NOW - 8 * 86_400_000;
const LOCALES = Object.fromEntries(["en", "fr", "es", "de"].map((id) => [id, JSON.parse(fs.readFileSync(new URL(`../../locales/${id}.json`, import.meta.url), "utf8"))]));
const translateIn = (id) => (key, ...values) => { assert.ok(LOCALES[id][key], `${id} ${key}`); return LOCALES[id][key].replace(/\{(\d)\}/g, (_, index) => values[index]); };
const check = (outcome, extra = {}) => ({ accountCheck: { at: NOW, handle: "acme", outcome, seen: "other.brand", ...extra } });
const setup = (settings, extra) => setupOf({ network: "youtube", settings: { isOn: true, handle: "acme", mode: "browserAuto", ...settings }, runStatus: "active", now: NOW, ...extra });
const api = (sender) => setup({ mode: "auto" }, { sender: { connected: true, handle: "acme", updatedAt: NOW, ...sender } });
const missing = (code) => setup({}, { missing: { code, action: "computer", alsoAction: "chrome", message: "English." } });
const OWN = { isOn: false, ownAnswersOn: true, ownMode: "browserAuto" };
const REASONS = [
  ...["screenHelper", "screenService", "screenPermission", "screenOff", "screenNotAllowed", "screenShared", "screenUnavailable", "screenNotOwner"].map((code) => ["browserAuto", missing(code)]),
  ...[setup({}), setup(check("match", { at: OLD })), setup(check("signedOut")), setup(check("unreadable")), setup(check("otherAccount")), setup(check("match"), { runStatus: "none" })].map((state) => ["browserAuto", state]),
  ...[setup(OWN, { readingNeeds: "helper" }), setup(OWN, { readingNeeds: "later" }), setup({ ...OWN, ownProof: { at: NOW, outcome: "noLinks" } }, { readsComments: true })].map((state) => ["browserAuto", state]),
  ...[setup({ mode: "auto" }), api({ canWrite: false }), api({ isRefused: true }), api({ handle: "other.brand" }), api({ handle: "other.brand", title: "acme" }), api({ updatedAt: null }), api({ updatedAt: OLD })].map((state) => ["auto", state]),
];

test("every reason a network can be 'to do' is said in the four languages, never with the server's English sentence", () => {
  const codes = new Set(REASONS.map(([, { code }]) => code));
  assert.equal(codes.size, 22);
  const said = {};
  for (const id of Object.keys(LOCALES)) {
    said[id] = REASONS.map(([mode, reason]) => {
      assert.equal(reason.state, "todo", reason.code);
      const text = reasonText(reason, { label: "YouTube", account: "@acme", mode, seen: "@other.brand" }, translateIn(id));
      assert.doesNotMatch(text, /undefined|\{\d\}|noyau screen-helper install/, `${id} ${reason.code}`);
      if (id !== "en") assert.notEqual(text, reason.message, `${id} ${reason.code}`);
      return text;
    });
    assert.equal(new Set(said[id]).size, REASONS.length, `${id}: each reason has its own sentence`);
  }
  for (const id of ["fr", "es", "de"]) said[id].forEach((text, index) => assert.notEqual(text, said.en[index], `${id} ${REASONS[index][1].code}`));
  assert.match(said.fr.join("\n"), /Sur YouTube, ton navigateur est connecté en tant que @other\.brand : bascule sur @acme/);
});

test("an unknown code keeps the server's sentence", () => {
  for (const code of ["later", "toString", undefined]) assert.equal(reasonText({ code, message: "From the server." }, {}, () => assert.fail("translated")), "From the server.");
});
