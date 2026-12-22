// SPDX-License-Identifier: AGPL-3.0-only
// A change sent again because its answer got lost: it gets the first answer, even when what it added was deleted since.
import crypto from "node:crypto";
import { CHANGE_ID, CHANGE_ID_HEADER, runsOnce } from "../../../packages/shared/change-id.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { logSwallowed } from "../observability.js";

const KEPT_MS = 30 * 86_400_000;
const MAX_PER_ACCOUNT = 5000;
const ABANDONED_MS = 10 * 60_000;

// Only the id of what was added: neither its text nor the result of a plugin action stays on disk.
const idsOf = (body) => Object.fromEntries(["todo", "note", "column"].filter((name) => body?.[name]?.id).map((name) => [name, { id: body[name].id }]));
const digest = (value) => crypto.createHash("sha256").update(value).digest("base64url");

/** @param {{ file: string, now?: () => number, maxPerAccount?: number, abandonedMs?: number }} options */
export function handledChanges({ file, now = () => Date.now(), maxPerAccount = MAX_PER_ACCOUNT, abandonedMs = ABANDONED_MS }) {
  const running = new Map();
  let handled = null;
  let writes = Promise.resolve();
  function load() {
    handled ||= readJsonFile(file, {}).then((saved) => new Map(Object.entries(saved)));
    return handled.catch((error) => { handled = null; throw error; });
  }

  // Oldest first, within one account: an account in a loop only pushes out its own ids.
  function remember(changes, key, entry) {
    changes.set(key, entry);
    const account = key.slice(0, key.indexOf("."));
    const own = [...changes.keys()].filter((known) => known.startsWith(`${account}.`));
    for (const known of own.slice(0, Math.max(0, own.length - maxPerAccount))) changes.delete(known);
    for (const [known, { at }] of changes) if (at < now() - KEPT_MS) changes.delete(known); else break;
    writes = writes.then(() => writeJsonAtomic(file, Object.fromEntries(changes), { space: 0 })).catch((error) => logSwallowed("handled-changes.write", error));
    return writes;
  }

  return async (request, response, next) => {
    const path = request.originalUrl.split("?")[0];
    const id = request.get(CHANGE_ID_HEADER);
    if (!id || !CHANGE_ID.test(id) || !runsOnce(request.method, path)) return next();
    let changes;
    // Unreadable for a moment: a change that may run twice is better than none that runs.
    try { changes = await load(); } catch (error) { logSwallowed("handled-changes.read", error); return next(); }
    const key = `${digest(request.profile.id).slice(0, 16)}.${digest(JSON.stringify([path, id]))}`;
    while (running.has(key)) await running.get(key);
    const known = changes.get(key);
    if (known) return response.status(known.status).json({ ...known.ids, isAlreadyHandled: true });
    // Its sender left while it waited: the next sending runs, not this one.
    if (response.destroyed) return undefined;
    let finish;
    let abandoned = null;
    const run = new Promise((resolve) => { finish = resolve; });
    running.set(key, run);
    const release = () => { clearTimeout(abandoned); if (running.get(key) === run) running.delete(key); finish(); };
    const send = response.json.bind(response);
    // Written down before the answer leaves: a restart in between must not run the change again.
    response.json = (body) => {
      response.json = send;
      if (response.statusCode >= 300) { release(); return send(body); }
      void remember(changes, key, { status: response.statusCode, ids: idsOf(body), at: now() }).then(() => { release(); send(body); });
      return response;
    };
    response.once("close", () => {
      if (response.json === send) return;
      // Answered without json(): nothing to remember. Otherwise the sender left and the change still runs: its id stays
      // taken until it is done, or for a while if it never ends.
      if (response.writableFinished) release();
      else { abandoned = setTimeout(release, abandonedMs); abandoned.unref(); }
    });
    return next();
  };
}
