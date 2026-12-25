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
