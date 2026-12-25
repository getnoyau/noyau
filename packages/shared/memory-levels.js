// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Memory trade-off set by one slider: each level is a full set of token budgets, so nothing else has to know about levels.
// launch: memory put in the launch prompt. refresh: memory read again after a compaction. handover: what a new engine receives.
// recall: one item read on demand. teamNotes: whether unsorted notes of other agents may fill a project without facts.
export const MEMORY_LEVELS = [
  { id: "saver", budgets: { launch: 900, refresh: 800, handover: 3000, recall: 800, teamNotes: false } },
  { id: "light", budgets: { launch: 1300, refresh: 1100, handover: 4500, recall: 1000, teamNotes: true } },
  { id: "balanced", budgets: { launch: 1800, refresh: 1500, handover: 6000, recall: 1500, teamNotes: true } },
  { id: "rich", budgets: { launch: 2800, refresh: 2500, handover: 9000, recall: 2500, teamNotes: true } },
  { id: "complete", budgets: { launch: 4000, refresh: 4000, handover: 12_000, recall: 4000, teamNotes: true } },
];
export const DEFAULT_MEMORY_LEVEL = "balanced";

export const isMemoryLevel = (id) => MEMORY_LEVELS.some((level) => level.id === id);

export function memoryBudgets(id) {
  return (MEMORY_LEVELS.find((level) => level.id === id) || MEMORY_LEVELS.find((level) => level.id === DEFAULT_MEMORY_LEVEL)).budgets;
}
