// SPDX-License-Identifier: AGPL-3.0-only
// Word search over short texts: no index, no model. Rare words weigh more than common ones.
const MIN_WORD = 3;

export function wordsOf(text) {
  return new Set(String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= MIN_WORD));
}

/** Items that share words with the query, best first: [{ item, score }]. */
export function searchByWords(query, items, textOf = (item) => item.text) {
  const wanted = [...wordsOf(query)];
  if (!wanted.length || !items.length) return [];
  const indexed = items.map((item) => ({ item, words: wordsOf(textOf(item)) }));
  const weight = new Map(wanted.map((word) => [word, Math.log(1 + items.length / (1 + indexed.filter(({ words }) => words.has(word)).length))]));
  return indexed.map(({ item, words }) => ({ item, score: wanted.reduce((sum, word) => sum + (words.has(word) ? weight.get(word) : 0), 0) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
}

/** Share of common words between two texts, from 0 to 1. */
export function similarity(left, right) {
  const a = wordsOf(left);
  const b = wordsOf(right);
  if (!a.size || !b.size) return 0;
  const common = [...a].filter((word) => b.has(word)).length;
  return common / (a.size + b.size - common);
}
