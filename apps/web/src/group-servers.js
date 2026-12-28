// SPDX-License-Identifier: AGPL-3.0-only
// The phone and a group of computers where another one can take over (docs/backup-design.md, section 9): it keeps
// where the members are, and opens the active one when its own computer is away or on standby.
import { knownServer, rememberServer } from "./known-servers.js";

const GROUPS_KEY = "noyau:server-groups";

const originOf = ({ host, port } = {}) => { try { return host && Number.isInteger(port) ? new URL(`https://${host}:${port}`).origin : null; } catch { return null; } };

export function serverGroups(storage = globalThis.localStorage) {
  try { const list = JSON.parse(storage.getItem(GROUPS_KEY)); return Array.isArray(list) ? list.filter((group) => Array.isArray(group?.members)) : []; } catch { return []; }
}

// `answer` is GET /api/peers/members of `server`. A list older than the one held is ignored. A "Keeps my copy"
// computer is never remembered: the session is only ever offered to a computer that may take over.
export function rememberGroups(server, answer, storage = globalThis.localStorage) {
  const groups = serverGroups(storage);
  for (const group of answer?.groups || []) {
    const held = groups.findIndex((item) => item.groupId === group.groupId);
    if (held >= 0 && groups[held].epoch > group.epoch) continue;
    const members = group.members.filter((member) => member.role === "takeover")
      .map((member) => ({ id: member.id, name: member.name, pin: member.pin, origins: (member.addresses || []).map(originOf).filter(Boolean) }));
    // The address the phone really uses may not be one the member announced (VPN, host name): kept with it.
    const self = members.find((member) => member.id === group.self);
    if (self && !self.origins.includes(server)) self.origins.unshift(server);
    const entry = { groupId: group.groupId, epoch: group.epoch, members };
    if (held >= 0) groups[held] = entry; else groups.push(entry);
    for (const member of members) {
      const origin = member.origins[0];
      if (origin && member.id !== group.self && !member.origins.some((item) => knownServer(item, storage))) rememberServer(origin, { name: member.name, pin: member.pin }, storage);
    }
  }
  storage.setItem(GROUPS_KEY, JSON.stringify(groups));
  // The computer in use stays first in the list.
  if (knownServer(server, storage)) rememberServer(server, {}, storage);
}

const groupOf = (server, storage) => serverGroups(storage).find((group) => group.members.some((member) => member.origins.includes(server))) || null;

/**
 * The member of the group of `server` that is active now, or null. Only a computer that holds the group's data accepts
 * the session, and it must say itself that it is the active one. `trust(origin, pin)` pins the listed certificate
 * first and throws when the computer presents another one.
 */
export async function findActive(server, { ask, trust, token, storage = globalThis.localStorage }) {
  const group = groupOf(server, storage);
  if (!group || !token) return null;
  const answers = await Promise.all(group.members.flatMap((member) => member.origins.filter((origin) => origin !== server).map(async (origin) => {
    try {
      await trust(origin, member.pin);
      const answer = await ask(origin, token);
      const found = answer?.groups?.find((item) => item.groupId === group.groupId);
      return found && found.self === member.id && found.activeId === member.id && !found.standby && found.epoch >= group.epoch ? { origin, epoch: found.epoch, answer } : null;
    } catch { return null; }
  })));
  const best = answers.filter(Boolean).sort((a, b) => b.epoch - a.epoch)[0];
  if (!best) return null;
  rememberGroups(best.origin, best.answer, storage);
  return best.origin;
}

/**
 * Asks the current computer for its group. When it is away or on standby, looks for the active member.
 * Returns the address to open instead, or null to stay.
 */
export async function followGroup({ server, lost, read, ...options }) {
  if (!server) return null;
  if (!lost) {
    const answer = await read();
    if (!answer) return null;
    rememberGroups(server, answer, options.storage);
    if (!answer.groups?.some((group) => group.standby)) return null;
  }
  return findActive(server, options);
}
