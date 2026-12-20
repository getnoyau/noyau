// SPDX-License-Identifier: AGPL-3.0-only
// What moving or copying a skill to another scope allows: read by the drag, the menus and the window that asks.
const MAX_NAME_LENGTH = 64;

export const canReceiveSkill = (scope) => Boolean(scope) && scope.kind !== "trash" && !scope.readOnly;

export function freeName(name, taken) {
  for (let count = 1; ; count += 1) {
    const suffix = count === 1 ? "-copy" : `-copy-${count}`;
    const candidate = `${name.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

// ref: { scope, root, name } of the skill; linked: "global" | "external" | null, its entry in the list being a symbolic link.
export function planTransfer({ ref, linked = null, to, toRoot = 0 }) {
  const taken = new Set((to?.skills || []).filter((item) => Number(item.root) === Number(toRoot)).map((item) => item.name));
  const isSamePlace = to?.id === ref.scope && Number(toRoot) === Number(ref.root);
  return {
    isSamePlace,
    canMove: !linked && !isSamePlace,
    taken,
    isNameTaken: taken.has(ref.name),
    suggestedName: taken.has(ref.name) ? freeName(ref.name, taken) : ref.name,
  };
}
