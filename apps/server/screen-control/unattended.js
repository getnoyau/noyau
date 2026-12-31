// SPDX-License-Identifier: AGPL-3.0-only
// "Full autonomy (unsafe)": for a limited time, one agent deletes, publishes, signs in and changes system settings without a
// card. It lies over the agent's own mode, which comes back when it ends. Only the signed-in owner gives it (routes/screen-control.js),
// to one agent or as the default of all their agents.
import { httpError } from "../http-error.js";

export const UNATTENDED = "unattended";
const HOUR_MS = 3_600_000;
// null: until the person turns it off.
export const DURATIONS = { "1h": HOUR_MS, "8h": 8 * HOUR_MS, "until-off": null };
// A payment is apart: it asks unless the person also chose that it does not.
const WAIVED_KINDS = new Set(["delete", "publish", "sign-in", "system"]);
// Drivers cut the name on their banner at 60 characters: the mode must not be what is lost.
const BANNER_NAME_CHARS = 30;

// accepts: given since the window says so. An older "until I turn it off" does not cover terms and permissions.
export const isWaived = (grant, kind) => Boolean(grant) && (WAIVED_KINDS.has(kind) || (kind === "pay" && grant.pays === true) || (kind === "accept" && grant.accepts === true));

export const bannerName = (name, mode) => (mode === UNATTENDED ? `${String(name || "An agent").slice(0, BANNER_NAME_CHARS)} · Full autonomy (unsafe)` : name);

// sessionId is part of the grant: copied to another agent's record, it is worth nothing.
export function newGrant(sessionId, { duration = "1h", pays = false } = {}, now = Date.now()) {
  if (!Object.hasOwn(DURATIONS, duration)) throw httpError(`Duration is one of: ${Object.keys(DURATIONS).join(", ")}.`);
  const durationMs = DURATIONS[duration];
  return { sessionId, atMs: now, untilMs: durationMs === null ? null : now + durationMs, pays: pays === true, accepts: true };
}

const isInTime = (grant, now) => grant.untilMs === null || now < grant.untilMs;
export const isGrantValid = (grant, sessionId, now) => Boolean(grant) && grant.sessionId === sessionId && isInTime(grant, now);

// For every agent without a mode of its own (manager.js says which): a payment always asks, whatever is sent or stored.
export function newDefaultGrant({ duration } = {}, now = Date.now()) {
  const { sessionId: _sessionId, pays: _pays, ...given } = newGrant(null, { duration }, now);
  return given;
}

export const validDefaultGrant = (grant, now) => (grant && Number.isFinite(grant.atMs) && isInTime(grant, now) ? { ...grant, pays: false, isDefault: true } : null);

// atMs: when the last one was done. The conversation shows the summary there, not at its end for ever.
const addKind = (done, kind, atMs) => ({ count: (done?.count || 0) + 1, kinds: { ...done?.kinds, [kind]: (done?.kinds?.[kind] || 0) + 1 }, atMs });
// Summaries saved before they had a date get one once; an action done meanwhile has already set it.
const withDate = (done, atMs) => (done && !done.atMs ? { ...done, atMs } : done);

// done: what the agent did without asking, until the person closes the summary.
export function memoryGrants() {
  const grants = new Map();
  const done = new Map();
  const put = (map, id, value) => { if (value) map.set(id, value); else map.delete(id); };
  return {
    ids: () => [...grants.keys()],
    get: (id) => grants.get(id) || null,
    set: async (id, grant) => put(grants, id, grant),
    done: (id) => done.get(id) || null,
    add: async (id, kind, atMs = Date.now()) => put(done, id, addKind(done.get(id), kind, atMs)),
    date: async (id, atMs) => put(done, id, withDate(done.get(id), atMs)),
    clearDone: async (id) => put(done, id, null),
  };
}

// Kept on the agent's record, in fields no ordinary write of the record can change.
export function storeGrants(store) {
  const GRANT = "screenUnattended";
  const DONE = "screenUnasked";
  store.hold?.(GRANT);
  store.hold?.(DONE);
  const put = async (id, field, value) => { if (value || store.get(id)?.[field]) await store.setHeld(id, field, value); };
  return {
    ids: () => Object.keys(store.all()).filter((id) => store.get(id)?.[GRANT]),
    get: (id) => store.get(id)?.[GRANT] || null,
    set: (id, grant) => put(id, GRANT, grant),
    done: (id) => store.get(id)?.[DONE] || null,
    add: (id, kind, atMs = Date.now()) => put(id, DONE, addKind(store.get(id)?.[DONE], kind, atMs)),
    date: (id, atMs) => put(id, DONE, withDate(store.get(id)?.[DONE], atMs)),
    clearDone: (id) => put(id, DONE, null),
  };
}
