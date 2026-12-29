// SPDX-License-Identifier: AGPL-3.0-only
// Stop pauses one agent's screen: the setting is not touched, the pause is kept with the agent, and only the person lifts it.
// A paused agent may ask for the screen once, and only after the person has written to it again.
// The record: { atMs, card: null | "ready" (may ask) | "asked" | "refused" (never again), by?: the agent whose Stop it is,
// notice?: true from the person's own Stop until they write or close it (the card in the conversation) }.
// A Stop also pauses the agents that one created.

export const PAUSED_PREFIX = "The person stopped you";
export const pausedMessage = (sessionId) => `${PAUSED_PREFIX}: screen control is paused for this agent. Do not retry and do not look for another way: ask them what they want, and wait. Only they can let you go on, with “Let it continue” in your Computer tab (/?session=${encodeURIComponent(sessionId)}).`;
export const OFF_MESSAGE = "Screen control is off for this agent: the person turned it off. Do not look for another way; ask them. They can turn it on with the switch at the bottom of this agent's edit window, or in Settings > Agents: /?view=settings&section=agents";

// Kept in memory when nothing else keeps it.
export function memoryPauses() {
  const kept = new Map();
  return { get: (id) => kept.get(id) || null, set: (id, pause) => { if (pause) kept.set(id, pause); else kept.delete(id); } };
}

// The pause lives on the agent's record, so a restart does not lift it. No other writer of the record can change it.
export function storePauses(store) {
  store.hold?.("screenPaused");
  // Every id an agent has gone by: a switched engine gives it a new one, and what it did before stays under the old.
  const namesOf = (id) => {
    const entry = store.get(id);
    return new Set([id, entry?.agentId, ...(entry?.agentAliases || [])].filter(Boolean));
  };
  return {
    namesOf,
    get: (id) => store.get(id)?.screenPaused || null,
    set: (id, pause) => {
      const entry = store.get(id);
      if (!entry || (!pause && !entry.screenPaused)) return undefined;
      return store.setHeld(id, "screenPaused", pause);
    },
    // Agents this one created, and theirs.
    childrenOf: (id) => {
      const entries = Object.entries(store.all());
      const found = new Set();
      const parents = [id];
      while (parents.length) {
        const parent = parents.shift();
        const names = namesOf(parent);
        for (const [child, other] of entries) {
          if (child === id || found.has(child) || !(names.has(other.creatorId) || names.has(other.missionParent))) continue;
          found.add(child);
          parents.push(child);
        }
      }
      return [...found];
    },
  };
}

// The pause a new record starts with: its own earlier one (switched engine, restored archive), else its creator's.
// Read by tmux.create as it writes the record, with nothing awaited in between.
export function pauseAtCreation(store, { replaceId = null, migratedFrom = null, creatorId = null, missionParent = null, screenPaused = null }, now = Date.now()) {
  // A record that replaces another keeps what that one has, which the store sees to.
  if (replaceId) return null;
  const own = screenPaused || (migratedFrom && store.get(migratedFrom)?.screenPaused);
  if (own) return own;
  for (const parent of [creatorId, missionParent]) {
    const paused = parent && store.get(parent)?.screenPaused;
    if (paused) return { atMs: now, card: null, by: paused.by || parent };
  }
  return null;
}

// The agents the settings list: turned off, or paused.
export function screenOffAgents(entries, primaryProfileId) {
  return Object.entries(entries)
    .filter(([, entry]) => (entry.profileId || primaryProfileId) === primaryProfileId && entry.assistant !== "shell" && !entry.archived && (entry.screenControl === false || entry.screenPaused))
    .map(([sessionId, entry]) => ({ sessionId, name: entry.name || "", paused: Boolean(entry.screenPaused), ...(entry.screenPaused?.notice ? { notice: true } : {}), ...(entry.screenPaused?.by ? { byName: entries[entry.screenPaused.by]?.name || "" } : {}) }));
}

// Once, for the agents an earlier Stop turned off: their setting stays off, and they get the same one-tap card as a paused one.
// Off by a person's switch stays off: only a Stop that nothing came after counts.
export async function pauseStoppedBefore({ entries, pauses, history, settingChanges }) {
  const marked = [];
  const changes = await settingChanges();
  for (const [sessionId, entry] of Object.entries(entries)) {
    if (entry.screenControl !== false || entry.screenPaused) continue;
    const stoppedAtMs = Math.max(0, ...(await history(sessionId)).filter((step) => step.actor === "user" && step.action === "stop").map((step) => step.atMs),
      ...changes.filter((change) => change.sessionId === sessionId && change.action === "screen-control.stop").map((change) => change.atMs));
    const chosenAtMs = Math.max(0, ...changes.filter((change) => change.sessionId === sessionId && change.action !== "screen-control.stop").map((change) => change.atMs));
    if (!stoppedAtMs || chosenAtMs > stoppedAtMs) continue;
    await pauses.set(sessionId, { atMs: stoppedAtMs, card: null });
    marked.push(sessionId);
  }
  return marked;
}
