// SPDX-License-Identifier: AGPL-3.0-only
// Catalogue search: every typed word must appear in the card, whatever its case, accents or order.
const fold = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** One searchable line per card. `pick` returns a text in the current language, `categoryName` the label of a category. */
export function indexPlaybooks(cards, pick, categoryName) {
  return cards.map((card) => ({
    card,
    text: fold([pick(card.title), pick(card.summary), categoryName(card.category), ...(card.preview?.steps || []).map((step) => pick(step.title))].join("\n")),
  }));
}

export function searchPlaybooks(index, { query = "", category = "all" } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return index.filter(({ card, text }) => (category === "all" || card.category === category) && words.every((word) => text.includes(word))).map(({ card }) => card);
}
