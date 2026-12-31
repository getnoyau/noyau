// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Places the cards of a conversation (requests, summaries) among its messages.
const time = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);

/**
 * items: what is drawn for each message, in the same order as messages. A card goes before the first message later than it;
 * one without a date waits for the person, at the end. isRecord: the card only tells what was done, so when it is older than
 * every message loaded it waits, unseen, for the page it belongs to.
 * @template T
 * @param {T[]} items
 * @param {{ at?: number | string }[]} messages
 * @param {{ atMs?: number, card: T, isRecord?: boolean }[]} cards
 */
export function placeCards(items, messages, cards, { hasOlder = false } = {}) {
  const out = [...items];
  // Latest first, so an insertion never moves the place of the next one.
  for (const { atMs, card, isRecord } of [...cards].sort((a, b) => (b.atMs || Infinity) - (a.atMs || Infinity))) {
    const next = atMs ? messages.findIndex((message) => time(message.at) > atMs) : -1;
    if (isRecord && hasOlder && next === 0) continue;
    out.splice(next < 0 ? items.length : next, 0, card);
  }
  return out;
}
