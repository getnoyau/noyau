// SPDX-License-Identifier: AGPL-3.0-only
// Which items a module tracker shows and which one is selected: plain functions, no React.

export const statusFieldOf = (config) => config.fields.find((field) => field.id === config.archive?.field) || config.fields.find((field) => field.type === "select");

// Written content fills the page beside a narrow list. A tracker with images keeps its list of thumbnails.
export const isSplitTracker = (config) => config.fields.some((field) => field.type === "longtext") && !config.fields.some((field) => field.type === "image");

// Without an archive every item is active, even one archived back when the module had an archive.
export function sortItems(config, items) {
  const statusField = statusFieldOf(config);
  const order = statusField?.options || [];
  const rank = (item) => { const index = order.indexOf(item[statusField?.id]); return index < 0 ? order.length : index; };
  const place = (item) => (Number.isFinite(item.position) ? item.position : Infinity);
  const isArchived = (item) => Boolean(config.archive && item.archivedAt);
  const byPosition = (a, b) => (place(a) === place(b) ? rank(a) - rank(b) || String(a.createdAt).localeCompare(String(b.createdAt)) : place(a) - place(b));
  return {
    isArchived,
    active: items.filter((item) => !isArchived(item)).sort(byPosition),
    archived: items.filter(isArchived).sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt))),
    ordered: items.slice().sort(byPosition),
  };
}

const plain = (value) => String(value ?? "").replace(/<[^>]*>/g, " ").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function matchesQuery(config, item, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = config.fields.filter((field) => field.type !== "checkbox").map((field) => plain(item[field.id])).join(" ");
  return words.every((word) => text.includes(word));
}

// Rows of the list and the archive. `held` stays in the list although its new status or name left the filter: it is being edited.
export function visibleItems(config, items, { filter = "", query = "", held = null } = {}) {
  const statusField = statusFieldOf(config);
  const { isArchived, ordered, archived } = sortItems(config, items);
  return {
    shown: ordered.filter((item) => item.id === held || (!isArchived(item) && (!filter || item[statusField?.id] === filter) && matchesQuery(config, item, query))),
    archived: archived.filter((item) => item.id !== held && matchesQuery(config, item, query)),
  };
}

// The item the person chose while it is listed, else the first one.
export function selectedItem({ shown, archived }, chosen) {
  return shown.find((item) => item.id === chosen) || archived.find((item) => item.id === chosen) || shown[0] || null;
}

// The id that takes over when `id` is deleted: the next row, or the previous one at the end.
export function neighbourId(ids, id) {
  const index = ids.indexOf(id);
  return index < 0 ? null : ids[index + 1] ?? ids[index - 1] ?? null;
}

export function stepId(ids, id, delta) {
  const index = ids.indexOf(id);
  return index < 0 ? ids[0] ?? null : ids[Math.min(ids.length - 1, Math.max(0, index + delta))];
}

const LINK = /^https?:\/\/\S+$/i;
// Short name of a link: the site as the label writes it ("TikTok link" on tiktok.com gives "TikTok"), else the label.
export function linkName(label, url) {
  if (!LINK.test(url || "")) return null;
  let host = "";
  try { host = new URL(url).hostname; } catch { return null; }
  for (const part of host.split(".").slice(0, -1).reverse()) {
    const at = part.length > 2 ? label.toLowerCase().indexOf(part) : -1;
    if (at >= 0) return label.slice(at, at + part.length);
  }
  return label;
}
