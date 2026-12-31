// SPDX-License-Identifier: AGPL-3.0-only
// How long an unlocked vault stays open. The key stays in this process's memory whatever the choice.
export const STAY_CHOICES = ["15m", "8h", "restart"];
export const STAY_DEFAULT = "15m";
const EIGHT_HOURS = 8 * 60 * 60_000;

export const validStay = (value) => (STAY_CHOICES.includes(value) ? value : null);

// 15 minutes counts from the last use, 8 hours from the unlock, "restart" never ends by itself.
export function stayEndsAt(state, idleMs) {
  if (state.stay === "restart") return null;
  return state.stay === "8h" ? state.openedAt + EIGHT_HOURS : state.touchedAt + idleMs;
}

export function isStayOver(state, now, idleMs) {
  const end = stayEndsAt(state, idleMs);
  return end !== null && now > end;
}

// What is readable before any password: set apart by its owner, or never opened by itself or by name (isUnset).
export const isListedApart = (stored) => Boolean(stored.isApart) || !stored.apart;
export const isUnset = (stored) => !stored.apart && !stored.isApart;

// One password, every vault of one owner that uses it. A vault set apart opens only when it is named.
export async function unlockOwned(vault, vaults, scope, password, { stay = null, isForAll = false, include = [] } = {}) {
  const first = await vault.unlock(scope, password, { stay });
  const opened = [];
  const otherPassword = [];
  const apart = [];
  for (const other of vaults) {
    if (other.scope === scope) continue;
    const stored = await vault.read(other.scope);
    if (!stored) continue;
    const isNamed = include.includes(other.projectId);
    if (isListedApart(stored) && !isNamed) { apart.push({ projectId: other.projectId, name: other.name }); continue; }
    // A damaged vault must not undo the unlock that was asked for.
    const result = await vault.openAlong(other.scope, password, { stay: isForAll ? first.stay : null, isNamed }).catch(() => null);
    if (result?.isApart) apart.push({ projectId: other.projectId, name: other.name, wasUnmarked: true });
    else if (result) opened.push({ projectId: other.projectId, name: other.name, token: result.token });
    else otherPassword.push(other.name);
  }
  return { ...first, opened, otherPassword, apart };
}

// "Lock now": every open vault of this owner.
export async function lockOwned(vault, vaults) {
  let count = 0;
  for (const { scope } of vaults) {
    if (!vault.session(scope)) continue;
    vault.lock(scope);
    await vault.log(scope, { action: "lock", actor: "fondateur" });
    count += 1;
  }
  return { ok: true, count };
}
