// SPDX-License-Identifier: AGPL-3.0-only
// Stop pauses one agent's screen: the setting is not touched, the pause is kept with the agent, and only the person lifts it.
// A paused agent may ask for the screen once, and only after the person has written to it again.
// The record: { atMs, card: null | "ready" (may ask) | "asked" | "refused" (never again) }.

export const PAUSED_PREFIX = "The person stopped you";
export const pausedMessage = (sessionId) => `${PAUSED_PREFIX}: screen control is paused for this agent. Do not retry and do not look for another way: ask them what they want, and wait. Only they can let you go on, with “Let it continue” in this conversation (/?session=${encodeURIComponent(sessionId)}) or in its Computer tab.`;
export const OFF_MESSAGE = "Screen control is off for this agent: the person turned it off. Do not look for another way; ask them. They can turn it on with the switch at the bottom of this agent's edit window, or in Settings > Agents: /?view=settings&section=agents";

// Kept in memory when nothing else keeps it.
export function memoryPauses() {
  const kept = new Map();
  return { get: (id) => kept.get(id) || null, set: (id, pause) => { if (pause) kept.set(id, pause); else kept.delete(id); } };
}

// The pause lives on the agent's record, so a restart does not lift it.
export function storePauses(store) {
  return {
    get: (id) => store.get(id)?.screenPaused || null,
    set: (id, pause) => {
      const entry = store.get(id);
      if (!entry || (!pause && !entry.screenPaused)) return undefined;
      const { screenPaused: _lifted, ...rest } = entry;
      return store.set(id, pause ? { ...rest, screenPaused: pause } : rest);
    },
  };
}

// The agents the settings list: turned off, or paused.
export function screenOffAgents(entries, primaryProfileId) {
  return Object.entries(entries)
    .filter(([, entry]) => (entry.profileId || primaryProfileId) === primaryProfileId && entry.assistant !== "shell" && !entry.archived && (entry.screenControl === false || entry.screenPaused))
    .map(([sessionId, entry]) => ({ sessionId, name: entry.name || "", paused: Boolean(entry.screenPaused) }));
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
