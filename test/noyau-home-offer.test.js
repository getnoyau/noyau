// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { OFFER_PAUSE_MS, dismissOffer, noteLocalConnection, offerDue, readOffer } from "../apps/web/src/noyau-home-offer.js";

const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) }; };

test("the offer waits for a home-only connection", () => {
  const storage = memory();
  assert.equal(offerDue(readOffer(storage), { now: 10, enabled: true }), false);
  noteLocalConnection(5, storage);
  assert.equal(offerDue(readOffer(storage), { now: 10, enabled: true }), true);
  assert.equal(noteLocalConnection(9, storage).localAt, 5);
});

test("the offer stays hidden off the store app and on a Noyau Connect server", () => {
  const state = { localAt: 1 };
  assert.equal(offerDue(state, { now: 2, enabled: false }), false);
  assert.equal(offerDue(state, { now: 2, enabled: true, onHomeServer: true }), false);
});

test("a dismissal pauses the offer for 30 days", () => {
  const storage = memory();
  noteLocalConnection(1, storage);
  dismissOffer(100, storage);
  assert.equal(offerDue(readOffer(storage), { now: 100 + OFFER_PAUSE_MS - 1, enabled: true }), false);
  assert.equal(offerDue(readOffer(storage), { now: 100 + OFFER_PAUSE_MS, enabled: true }), true);
});

test("unreadable storage reads as an empty state", () => {
  assert.deepEqual(readOffer({ getItem: () => "{oops" }), {});
  assert.deepEqual(readOffer(null), {});
});
