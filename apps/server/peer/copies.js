// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Which copy of a group's data another machine would take. Copies are ordered by the epoch and the number their writer
// gave them, never by a clock: a machine that was replaced may be hours ahead.

/** Who led each epoch, from the lists held, oldest first: of two that took over at once, the last one held won. */
export const winnersOf = (history) => new Map(history.map((list) => [list.epoch, list.activeId]));

const place = (manifest) => [manifest.machine?.epoch || 1, manifest.machine?.number || 0];
export const compareCopies = (a, b) => {
  const [x, y] = [place(a), place(b)];
  return x[0] - y[0] || x[1] - y[1] || String(a.createdAt).localeCompare(String(b.createdAt));
};

/**
 * The newest copy, and the newest complete one. What a machine wrote under an epoch another one led is left out.
 * @template {{ name: string, manifest: any }} S @param {S[]} snapshots @param {Map<number, string>} [winners]
 * @returns {{ newest: S | null, complete: S | null }}
 */
export function pickCopies(snapshots, winners = new Map()) {
  const lineage = snapshots.filter(({ manifest }) => {
    const { epoch = 1, memberId } = manifest.machine || {};
    return !memberId || !winners.has(epoch) || winners.get(epoch) === memberId;
  }).sort((a, b) => compareCopies(b.manifest, a.manifest));
  return { newest: lineage[0] || null, complete: lineage.find((item) => item.manifest.status === "complete") || null };
}
