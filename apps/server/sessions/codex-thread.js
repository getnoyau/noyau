// SPDX-License-Identifier: AGPL-3.0-only
// Records the thread a Codex pane really shows: /new, /resume and the command center change it without telling Noyau.
export async function followCodexThread({ session, metadata, store, usage }) {
  if (session?.assistant !== "codex" || !session.panePid) return metadata;
  const threadId = metadata?.threadId
    ? await usage.currentCodexThread(session.panePid, metadata)
    : await usage.discoverCodexThread(session.panePid, metadata);
  if (!threadId || threadId === metadata?.threadId) return metadata;
  const current = store.get(session.id) || {};
  // Restarted, cleared or switched while the pane was read: that change wins.
  if ((current.threadId || null) !== (metadata?.threadId || null) || (current.assistant && current.assistant !== "codex")) return current;
  const updated = { ...current, threadId };
  await store.set(session.id, updated);
  return updated;
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });

/**
 * Notes the conversation of a Codex agent while it runs, without waiting for someone to look at it: a restart of the
 * machine or a sleep would otherwise start it again empty. Looked up when something happens to an agent that lacks
 * it, never on a timer of its own. find(id): the thread this agent's processes hold, null when in doubt.
 * @param {{ store: any, find: (id: string) => Promise<string | null>, wait?: (ms: number) => Promise<any> }} deps
 */
export function createCodexThreadKeeper({ store, find, wait = pause }) {
  const looking = new Set();
  const lacks = (id) => { const entry = store.get(id); return entry?.assistant === "codex" && !entry.threadId && !entry.hibernatedAt; };
  /** Never a thread another agent is known by. @param {string} id */
  const lookUp = async (id) => {
    const threadId = await find(id);
    return threadId && !Object.entries(store.all()).some(([other, entry]) => other !== id && entry.threadId === threadId) ? threadId : null;
  };
  /** @param {string} id @param {number} [delayMs] the CLI records a conversation a moment after it starts */
  const keep = async (id, delayMs = 10_000) => {
    if (!lacks(id) || looking.has(id)) return;
    looking.add(id);
    try {
      await wait(delayMs);
      if (!lacks(id)) return;
      const threadId = await lookUp(id);
      if (threadId && lacks(id)) await store.set(id, { ...store.get(id), threadId });
    } finally { looking.delete(id); }
  };
  return { keep, lookUp };
}
