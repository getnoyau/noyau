// SPDX-License-Identifier: AGPL-3.0-only
// Saves of a tracker, one queue per item: two saves of one item never overtake each other, and an answer only concerns its own item.
// `keep` picks the values worth keeping when a save fails (what was typed); they go with the next save of that item or with retry().
export function createSaveQueue(send, keep = (values) => values) {
  const entries = new Map();
  const dropped = new Set();
  const listeners = new Set();
  const notify = (event) => { for (const listener of listeners) listener(event); };
  const filled = (values) => Object.keys(values).length > 0;

  async function drain(id, entry) {
    while (filled(entry.waiting)) {
      entry.sending = entry.waiting;
      entry.waiting = {};
      let event;
      try { event = { id, item: await send(id, entry.sending) }; }
      catch (error) {
        event = { id, error };
        if (filled(entry.waiting)) entry.waiting = { ...keep(entry.sending), ...entry.waiting };
        else entry.failed = keep(entry.sending);
      }
      entry.sending = {};
      if (dropped.has(id)) return;
      if (!filled(entry.waiting)) entry.running = null;
      if (!entry.running && !filled(entry.failed)) entries.delete(id);
      notify(event);
    }
  }

  const queue = {
    save(id, values) {
      if (dropped.has(id)) return Promise.resolve();
      const entry = entries.get(id) || { waiting: {}, sending: {}, failed: {}, running: null };
      entries.set(id, entry);
      entry.waiting = { ...entry.failed, ...entry.waiting, ...values };
      entry.failed = {};
      entry.running ||= drain(id, entry);
      return entry.running || Promise.resolve();
    },
    // Local values the server has not confirmed yet: they win over anything it answers.
    pending(id) {
      const entry = entries.get(id);
      return entry ? { ...entry.failed, ...entry.sending, ...entry.waiting } : {};
    },
    failedIds: () => [...entries].filter(([, entry]) => filled(entry.failed)).map(([id]) => id),
    retry: () => Promise.all(queue.failedIds().map((id) => queue.save(id, {}))),
    settled: () => Promise.all([...entries.values()].map((entry) => entry.running)),
    // A deleted item: nothing more is sent for it.
    forget(id) { dropped.add(id); entries.delete(id); },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return queue;
}
