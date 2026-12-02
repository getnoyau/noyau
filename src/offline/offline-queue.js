// SPDX-License-Identifier: AGPL-3.0-only
// Rejoue la file hors ligne dans l'ordre. Une tâche créée hors ligne porte un id provisoire (localId) :
// les modifications suivantes visent l'id rendu par le serveur.
export async function replayQueue(queue, { send, skip = () => false }) {
  const remaining = [];
  const ids = new Map();
  let flushed = 0;
  for (const queued of queue) {
    let { path } = queued;
    let body = queued.body ? (typeof queued.body === "string" ? queued.body : JSON.stringify(queued.body)) : undefined;
    for (const [local, real] of ids) { path = path.split(local).join(real); if (body) body = body.split(local).join(real); }
    const item = { ...queued, path, body };
    if (skip(item)) { remaining.push(item); continue; }
    try {
      const response = await send(item);
      if (!response.ok) { remaining.push(item); continue; }
      flushed++;
      if (item.localId) { const created = await response.json().catch(() => null); if (created?.todo?.id) ids.set(item.localId, created.todo.id); }
    } catch {
      remaining.push(item);
    }
  }
  return { flushed, remaining };
}
