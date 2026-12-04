// SPDX-License-Identifier: AGPL-3.0-only
// Edits made offline in the former built-in Courses page and never sent: replayed once on the Courses plugin
// through the compatible /api/groceries/sync route, then the device copy is dropped. The plugin keeps its own copy.
import { groceriesStorageKey } from "./offline-data.js";

const MAX_ROUNDS = 8;

// send(body) answers { status, body }; a thrown error (offline, server down) keeps the copy for the next try.
export async function flushLegacyGroceries({ storageId, send, storage = localStorage }) {
  const key = groceriesStorageKey(storageId);
  let saved;
  try { saved = JSON.parse(storage.getItem(key) || "null"); } catch { saved = null; }
  if (!saved || typeof saved !== "object") return { sent: 0, dropped: 0, done: false };
  let pending = Array.isArray(saved.pending) ? saved.pending.filter((operation) => operation && typeof operation.id === "string") : [];
  let base = Number.isSafeInteger(saved.server?.revision) ? saved.server.revision : 0;
  let sent = 0, dropped = 0;
  for (let round = 0; pending.length && round < MAX_ROUNDS; round++) {
    const batch = pending.slice(0, 200);
    const { status, body } = await send({ baseRevision: base, operations: batch });
    if (status === 409 && body?.conflict && Number.isSafeInteger(body.state?.revision)) { base = body.state.revision; continue; } // replayed on the current list
    if (status === 422 && body?.invalid) { pending = pending.filter((operation) => operation.id !== body.operationId); dropped++; if (Number.isSafeInteger(body.state?.revision)) base = body.state.revision; continue; }
    if (status === 200 && Array.isArray(body?.accepted)) {
      const accepted = new Set(body.accepted);
      sent += batch.filter((operation) => accepted.has(operation.id)).length;
      pending = pending.filter((operation) => !accepted.has(operation.id));
      if (Number.isSafeInteger(body.state?.revision)) base = body.state.revision;
      continue;
    }
    // Plugin missing (404) or account refused: the edits stay on the device and are tried again later.
    storage.setItem(key, JSON.stringify({ ...saved, pending }));
    return { sent, dropped, done: false, status };
  }
  if (pending.length) { storage.setItem(key, JSON.stringify({ ...saved, pending })); return { sent, dropped, done: false }; }
  storage.removeItem(key);
  storage.removeItem(`noyau:groceries-scan:${storageId || "local"}`);
  return { sent, dropped, done: true };
}
