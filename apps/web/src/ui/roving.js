// SPDX-License-Identifier: AGPL-3.0-only
// Arrow keys move between the options of a radio group or a tab list (WAI-ARIA roving focus).
const NEXT_KEYS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function moveFocus(event, items, currentIndex, onPick) {
  const step = NEXT_KEYS[event.key];
  let index = step ? (currentIndex + step + items.length) % items.length : null;
  if (event.key === "Home") index = 0;
  if (event.key === "End") index = items.length - 1;
  if (index === null) return;
  event.preventDefault();
  onPick(items[index].value);
  event.currentTarget.parentElement?.children[index]?.focus();
}
