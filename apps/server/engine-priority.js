// SPDX-License-Identifier: AGPL-3.0-only
// Engine and account priority set per profile in Settings. No stored order = the built-in behaviour.
import { quotaWindows } from "../../packages/shared/quota-fallback.js";
import { ENGINE_PREFERENCE } from "./engine-quota-choice.js";

const engineRank = (engine) => { const index = ENGINE_PREFERENCE.indexOf(engine); return index < 0 ? ENGINE_PREFERENCE.length : index; };
const stable = (items, compare) => items.map((item, index) => ({ item, index })).sort((a, b) => compare(a.item, b.item) || a.index - b.index).map(({ item }) => item);

// Default rows: the creation order (codex > claude > antigravity), other engines after, each engine's accounts as listed.
export const defaultPriority = (items) => stable(items, (a, b) => engineRank(a.engine) - engineRank(b.engine));

// Saved order first; subscriptions added since keep their default place after it.
export function orderItems(items, order) {
  const base = defaultPriority(items);
  if (!order) return base;
  const position = new Map(order.map((key, index) => [key, index]));
  const at = (item) => position.get(item.key) ?? order.length;
  return stable(base, (a, b) => at(a) - at(b));
}

// key -> rank (lower first), or null without a saved order.
export function priorityRank(order) {
  if (!order) return null;
  const position = new Map(order.map((key, index) => [key, index]));
  return (key) => position.get(key) ?? order.length;
}

// Rows for chooseEngine: enabled and signed-in subscriptions in order, then engines with no subscription listed at all.
export function creationOrder(items, order) {
  if (!order) return null;
  const rows = orderItems(items, order).filter((item) => item.enabled !== false && !item.status)
    .map((item) => ({ engine: item.engine, account: item.accountId || "primary" }));
  const listed = new Set(items.map((item) => item.engine));
  return [...rows, ...ENGINE_PREFERENCE.filter((engine) => !listed.has(engine))];
}

// Lowest window left, in percent, or null when unknown.
export function quotaLeft(quota) {
  const left = quotaWindows(quota).map((window) => window?.remainingPercent).filter(Number.isFinite);
  return left.length ? Math.max(0, Math.min(100, Math.round(Math.min(...left)))) : null;
}
