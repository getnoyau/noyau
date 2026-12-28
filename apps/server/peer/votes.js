// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What this machine voted, group by group: on disk before any answer, so that a restart cannot vote twice.
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

/** @typedef {import("./election.js").Kept} Kept */

const file = (dataDir) => path.join(dataDir, "peers", "votes.json");
let writing = Promise.resolve();

/** @returns {Promise<Kept | null>} */
export const readVote = async (dataDir, groupId) => (await readJsonFile(file(dataDir), {})).groups?.[groupId] || null;

/** @param {string} dataDir @param {string} groupId @param {(kept: Kept | null) => Kept | null} change */
function update(dataDir, groupId, change) {
  const write = async () => {
    const groups = (await readJsonFile(file(dataDir), {})).groups || {};
    const next = change(groups[groupId] || null);
    if (!next) return;
    await fs.mkdir(path.dirname(file(dataDir)), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(file(dataDir), { groups: { ...groups, [groupId]: next } }, { mode: 0o600 });
  };
  const done = writing.then(write, write);
  writing = done.then(() => {}, () => {});
  return done;
}

export const writeVote = (dataDir, groupId, kept) => update(dataDir, groupId, () => kept);
/** A lead won and not taken: given back to the active. */
export const forgetWin = (dataDir, groupId) => update(dataDir, groupId, (kept) => (kept?.won || kept?.keeps ? { votedEpoch: kept.votedEpoch, votedFor: kept.votedFor, won: false, ...(kept.won && kept.from ? { gave: kept.from } : {}) } : null));
