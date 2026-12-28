// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A group: the machines the owner paired around one Noyau. Its membership list is signed by the active one and held by
// every member; its epoch goes up at each takeover, and whatever carries a lower one is refused.
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { verify } from "./identity.js";
import { PeerError } from "./limits.js";

/** @typedef {{ id: string, name: string, signKey: string, boxKey: string, pin: string, addresses: { host: string, port: number }[], role: "takeover" | "keep", repository: string | null, keys: Record<string, string> }} Member */
/**
 * `removed` remembers the members taken out, by their pairing, so that a list made without knowing cannot bring one back.
 * @typedef {{ groupId: string, epoch: number, version: number, activeId: string, from: { memberId: string, epoch: number, number: number } | null, members: Member[], removed?: { id: string, repository: string }[],
 *   auto?: boolean, by?: "owner" | "election", votes?: { from: string, proof: string }[], sig: string }} List
 */

/** Removals a list carries. */
export const REMOVED = 100;

/**
 * Of two lists two machines signed for the same epoch, the one every member keeps: the owner's press over an election,
 * then the one that started from the newer copy, else a fixed order of the machines.
 * @param {List} a @param {List} b
 */
export const outranks = (a, b) => (Number(a.by !== "election") - Number(b.by !== "election") || (a.from?.epoch || 0) - (b.from?.epoch || 0)
  || (a.from?.number || 0) - (b.from?.number || 0) || a.activeId.localeCompare(b.activeId)) > 0;

/** What a voter signs for a candidate. */
export const voteOf = (groupId, epoch, candidate, voter) => ({ groupId, epoch, candidate, voter });

/** A machine no person chose leads only with the votes of more than half of the members known here, three at least. */
function elected(held, next) {
  const voters = new Set((Array.isArray(next.votes) ? next.votes : []).filter((vote) => {
    const voter = memberOf(held, vote?.from);
    return voter && verify(voter.signKey, voteOf(next.groupId, next.epoch, next.activeId, voter.id), vote.proof);
  }).map((vote) => vote.from));
  return held.members.length >= 3 && voters.size > held.members.length / 2;
}

/** Lists kept, so that a member that was away can follow each step it missed. */
export const HISTORY = 20;
const ID = /^[\w-]{6,80}$/;

export const memberOf = (list, id) => list?.members.find((item) => item.id === id) || null;

/** @param {Omit<List, "sig">} list @param {import("./identity.js").Identity} identity @returns {List} */
export function signList(list, identity) {
  const { sig: _old, ...body } = /** @type {any} */ (list);
  return { ...body, sig: identity.sign(body) };
}

function wellFormed(list) {
  if (!list || !ID.test(String(list.groupId)) || !Number.isSafeInteger(list.epoch) || list.epoch < 1 || !Number.isSafeInteger(list.version) || list.version < 1) return false;
  if (!Array.isArray(list.members) || !list.members.length || list.members.length > 1000) return false;
  const ids = new Set(list.members.map((item) => item?.id));
  return ids.size === list.members.length && ids.has(list.activeId)
    && list.members.every((item) => ID.test(String(item.id)) && ["takeover", "keep"].includes(item.role) && typeof item.signKey === "string" && typeof item.boxKey === "string" && typeof item.pin === "string" && Array.isArray(item.addresses));
}

/**
 * Whether `next` may replace `held`. It must be signed by its active, which `held` already knew as a member that can
 * take over: a machine that only keeps the copy, a removed one or a stranger signs nothing anyone accepts.
 * @param {List} held @param {List} next
 * @returns {"newer" | "same"}
 */
export function follow(held, next) {
  if (!wellFormed(next) || next.groupId !== held.groupId) throw new PeerError(400, "bad-request", "Invalid membership list.");
  const signer = memberOf(held, next.activeId);
  const { sig, ...body } = next;
  if (!signer || signer.role !== "takeover" || !verify(signer.signKey, body, sig)) throw new PeerError(403, "not-a-member", "This machine is not allowed to lead this group.");
  if (next.epoch < held.epoch) throw new PeerError(409, "superseded", "Another machine took over since.");
  // A member's key never changes: a new key is a new member.
  if (next.members.some((item) => { const before = memberOf(held, item.id); return before && before.signKey !== item.signKey; })) throw new PeerError(400, "bad-request", "Invalid membership list.");
  // A change of leader by election proves itself, at a higher epoch or against another machine of the same one.
  if (next.by === "election" && (next.epoch > held.epoch || next.activeId !== held.activeId) && !elected(held, next)) throw new PeerError(403, "not-elected", "These votes do not make a majority.");
  if (next.epoch > held.epoch) return "newer";
  if (next.activeId !== held.activeId) {
    if (outranks(next, held)) return "newer";
    throw new PeerError(409, "superseded", "Another machine took over at the same time.");
  }
  if (next.version > held.version) return "newer";
  if (next.version === held.version && sig === held.sig) return "same";
  throw new PeerError(409, "stale-list", "A more recent membership list is already here.");
}

const stores = new Map();

/** The lists this machine holds, one group after another. One instance per data folder: writes follow each other. */
export function groupStore(dataDir) {
  const file = path.join(dataDir, "peers", "groups.json");
  const known = stores.get(file);
  if (known) return known;
  const all = async () => (await readJsonFile(file, {})).groups || {};
  let writing = Promise.resolve();
  const change = (apply) => {
    const write = async () => {
      const groups = await all();
      const result = await apply(groups);
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeJsonAtomic(file, { groups }, { mode: 0o600 });
      latest = tip(groups);
      return result;
    };
    const done = writing.then(write, write);
    writing = done.then(() => {}, () => {});
    return done;
  };
  // The latest list of each group, kept for the election, which looks every second.
  let latest = null;
  const tip = (groups) => new Map(Object.entries(groups).map(([id, chain]) => [id, chain.at(-1)]));
  const store = {
    all,
    ids: async () => [...(latest ||= tip(await all())).keys()],
    /** @returns {Promise<List | null>} */
    current: async (groupId) => (latest ||= tip(await all())).get(groupId) || null,
    /** @returns {Promise<List | null>} */
    get: async (groupId) => (await all())[groupId]?.at(-1) || null,
    history: async (groupId) => (await all())[groupId] || [],
    /** The first list of a group, or the machine's own new one. */
    set: (list) => change((groups) => { groups[list.groupId] = [...(groups[list.groupId] || []), list].slice(-HISTORY); }),
    /**
     * Applies lists received from another machine, oldest first; what is already held is skipped. Written to disk before
     * it returns, so that the epoch is stored before any answer.
     * @param {string} groupId @param {List[]} lists
     */
    accept: (groupId, lists) => change((groups) => {
      const chain = groups[groupId];
      if (!chain) throw new PeerError(404, "unknown", "Unknown group.");
      let held = chain.at(-1);
      const last = Array.isArray(lists) ? lists.at(-1) : null;
      if (!last) throw new PeerError(400, "bad-request", "Invalid membership list.");
      // Only the last list decides. An older step this member does not need, such as the losing side of two takeovers
      // at once, is skipped; every list applied is checked the same way.
      for (const next of lists) {
        try {
          if (follow(held, next) === "newer") { held = next; chain.push(next); }
        } catch (error) {
          if (next === last) throw error;
        }
      }
      groups[groupId] = chain.slice(-HISTORY);
      return held;
    }),
    remove: (groupId) => change((groups) => { delete groups[groupId]; }),
  };
  stores.set(file, store);
  return store;
}
