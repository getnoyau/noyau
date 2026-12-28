// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The active machine's side of its group: it writes the membership list, brings the paired machines into it, sends them
// every change, and gives a copy to a member that has none yet.
import crypto from "node:crypto";
import { Repository } from "../backup/repository.js";
import { newRecoveryKey } from "../backup/format.js";
import { memberOf, REMOVED, signList } from "./group.js";
import { canonical, sealTo } from "./identity.js";
import { callMember } from "./member-client.js";

const shape = (members) => canonical(members.map((item) => ({ ...item, keys: Object.keys(item.keys).sort() })));

/** Who a machine that received a list is, for its owner. */
export const namesOf = (list) => Object.fromEntries((list?.members || []).map((item) => [item.id, item.name]));

/** The card of each destination not yet in the group. An older Noyau has none: it keeps its token. */
async function cards(source, data) {
  await Promise.all(data.destinations.filter((item) => !item.grouped && !item.stopped).map(async (destination) => {
    const store = source.storeFor(destination);
    try {
      const card = await store.ok("GET", "/member");
      if (typeof card?.id !== "string" || typeof card.signKey !== "string" || typeof card.boxKey !== "string") return;
      destination.card = { id: card.id, signKey: card.signKey, boxKey: card.boxKey };
      await source.update(destination.id, { card: destination.card, memberId: card.id, groupNeeds: null });
    } catch (error) {
      // Not there now is tried again; an answer without the route means a Noyau to update.
      await source.update(destination.id, { groupNeeds: error.status === 404 ? "update" : "reach" });
    } finally { store.close(); }
  }));
}

/** The members of the next list: this machine, its destinations, and members that still wait for a copy. */
async function members(source, data, held, identity) {
  const own = await source.options.self(), before = memberOf(held, identity.id);
  // Not known yet (no network at this instant): what the group already had stays.
  const pin = own.pin || before?.pin || "", addresses = own.addresses.length ? own.addresses : before?.addresses || [];
  const self = { id: identity.id, name: source.options.name, signKey: identity.signKey, boxKey: identity.boxKey, pin, addresses, role: /** @type {const} */ ("takeover"), repository: null, keys: {} };
  const paired = data.destinations.filter((item) => item.card && !item.stopped).map((item) => ({
    id: item.card.id, name: item.name, signKey: item.card.signKey, boxKey: item.card.boxKey, pin: item.pin, addresses: item.addresses, role: item.role, repository: item.id, keys: {},
  }));
  const waiting = (held?.members || []).filter((item) => !item.repository && item.id !== identity.id && !paired.some((other) => other.id === item.id));
  const all = [self, ...paired, ...waiting.map((item) => ({ ...item, keys: {} }))];
  const takers = all.filter((item) => item.role === "takeover");
  for (const member of paired) {
    const key = Buffer.from(data.destinations.find((item) => item.id === member.repository).key, "base64");
    const before = memberOf(held, member.id);
    // Kept as long as the same members may open it: sealing again would change the list each time.
    member.keys = before?.repository === member.repository && Object.keys(before.keys).sort().join() === takers.map((item) => item.id).sort().join()
      ? before.keys : Object.fromEntries(takers.map((item) => [item.id, sealTo(item.boxKey, key)]));
  }
  return all;
}

/** Signs a new list when something changed. */
async function writeList(source, identity) {
  const data = await source.saved();
  if (!data.groupId) return null;
  const held = await source.groups.get(data.groupId);
  if (held && held.activeId !== identity.id) return null;
  const next = await members(source, data, held, identity);
  if (held && shape(held.members) === shape(next)) return held;
  // Voters changing by more than one could make two majorities that share nobody; under three there is none.
  const before = new Set((held?.members || []).map((item) => item.id));
  const moved = next.filter((item) => !before.has(item.id)).length + [...before].filter((id) => !next.some((item) => item.id === id)).length;
  const auto = Boolean(held?.auto) && moved <= 1 && next.length >= 3;
  const out = (held?.members || []).filter((item) => item.repository && !next.some((other) => other.id === item.id)).map(({ id, repository }) => ({ id, repository }));
  const removed = [...(held?.removed || []), ...out].slice(-REMOVED);
  const list = signList({ groupId: data.groupId, epoch: held?.epoch || 1, version: (held?.version || 0) + 1, activeId: identity.id, from: held?.from || null, members: next, removed,
    ...(held?.by ? { by: held.by } : {}), ...(auto ? { auto: true } : {}), ...(held?.votes ? { votes: held.votes } : {}) }, identity);
  await source.groups.set(list);
  return list;
}

/**
 * The list that turns automatic takeover on or off, sent to every member. With `above`, under an epoch higher than it.
 * @param {any} source @param {import("./identity.js").Identity} identity @param {boolean} on @param {{ above?: number }} [options]
 */
export async function setAuto(source, identity, on, { above = 0 } = {}) {
  const { groupId } = await source.saved();
  const held = await source.groups.get(groupId);
  if (!held || held.activeId !== identity.id) return;
  const { auto: _auto, votes, by, sig: _sig, ...body } = held;
  const epoch = above ? above + 1 : held.epoch;
  // A higher epoch is the owner's decision; at the same one, how this machine came to lead stays as proven.
  const how = above ? { by: /** @type {const} */ ("owner") } : { ...(by ? { by } : {}), ...(votes ? { votes } : {}) };
  const list = signList({ ...body, ...how, ...(on ? { auto: true } : {}), epoch, version: held.version + 1 }, identity);
  await source.groups.set(list);
  if (above) await source.change((data) => { for (const item of data.destinations) item.epoch = epoch; });
  await publish(source, list, identity);
}

/** Sends the list to every member that does not have this version yet. */
async function publish(source, list, identity) {
  const lists = await source.groups.history(list.groupId);
  await Promise.all(list.members.filter((member) => member.id !== identity.id).map(async (member) => {
    const data = await source.saved();
    const destination = data.destinations.find((item) => item.id === member.repository);
    if (data.told[member.id] === list.version && (!destination || (destination.grouped && !destination.lost))) return;
    try {
      if (destination && !destination.grouped) {
        const store = source.storeFor(destination);
        try { await store.ok("PUT", "/group", { json: { list } }); } finally { store.close(); }
        await source.update(destination.id, { grouped: true, groupNeeds: null });
      } else {
        const answer = await callMember(member, "PUT", `/api/peer/v1/group/${list.groupId}/list`, { json: { lists }, allowed: source.options.allowed });
        // It no longer has the copy this machine writes to (it had taken over, then lost): the upkeep opens another.
        if (destination && answer?.repository !== destination.id) await source.update(destination.id, { lost: true });
      }
      await source.change((saved) => { saved.told[member.id] = list.version; });
    } catch (error) {
      source.options.log(`group: ${member.name} did not take the list: ${error.message}`);
      // It holds a newer one: this machine may no longer be the active one.
      if (error.code === "superseded") source.options.superseded();
    }
  }));
}

/** A member without a copy, such as the machine this one took over from, is given one. */
async function open(source, list, identity, member) {
  let made;
  try {
    made = await callMember(member, "POST", `/api/peer/v1/group/${list.groupId}/repository`, { json: {}, proof: { identity, groupId: list.groupId, epoch: list.epoch, to: member.id }, allowed: source.options.allowed });
  } catch (error) { return source.options.log(`group: ${member.name} has no copy yet: ${error.message}`); }
  const key = crypto.randomBytes(32);
  const destination = { id: String(made.id), memberId: member.id, card: { id: member.id, signKey: member.signKey, boxKey: member.boxKey }, grouped: true, groupId: list.groupId, name: member.name, role: member.role,
    addresses: member.addresses, pin: member.pin, token: "", key: key.toString("base64"), epoch: list.epoch, paused: false, alertHours: 24, pairedAt: new Date(source.options.now()).toISOString() };
  const store = source.storeFor(destination);
  try {
    // A second try after a lost answer starts the copy again: nothing was sent under the first key.
    if (await Repository.describe(store)) await store.ok("DELETE", "/object", { query: { name: "repo.json" } });
    await Repository.create(store, { key, recoveryKey: newRecoveryKey() });
    await source.change((data) => { data.destinations = [...data.destinations.filter((item) => item.id !== destination.id && item.memberId !== destination.memberId), destination]; });
    await source.writeLedger(destination.id, store.ledger);
  } finally { store.close(); }
}

const running = new WeakMap();

/** Brings the group up to date with what is paired here. Safe to call at any time; calls follow each other. */
export function syncGroup(source) {
  const next = async () => {
    const data = await source.saved();
    if (!data.groupId) return;
    const identity = await source.identity();
    const held = await source.groups.get(data.groupId);
    if (held && held.activeId !== identity.id) return;
    await cards(source, data);
    let list = await writeList(source, identity);
    if (!list) return;
    await publish(source, list, identity);
    const lost = new Set((await source.saved()).destinations.filter((item) => item.lost).map((item) => item.memberId));
    const without = list.members.filter((item) => item.id !== identity.id && (!item.repository || lost.has(item.id)));
    if (!without.length) return;
    for (const member of without) await open(source, list, identity, member);
    list = await writeList(source, identity);
    if (list) await publish(source, list, identity);
  };
  const done = (running.get(source) || Promise.resolve()).then(next, next);
  running.set(source, done.then(() => {}, () => {}));
  return done;
}

/** The owner lets the paired machines take over from each other: they become a group. */
export async function formGroup(source) {
  await source.change((data) => { data.groupId ||= crypto.randomBytes(18).toString("hex"); });
  await syncGroup(source);
}
