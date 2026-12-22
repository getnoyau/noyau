// SPDX-License-Identifier: AGPL-3.0-only
// How many steps a plan has: its numbers when they follow 1, 2, 3 (on one line or several), else its lines.
export function planStepCount(plan) {
  const text = String(plan || "");
  let count = 0;
  for (const [, number] of text.matchAll(/(?:^|\s)(\d+)[.)](?=\s)/g)) if (Number(number) === count + 1) count += 1;
  return count || text.split("\n").filter((line) => line.trim()).length;
}
