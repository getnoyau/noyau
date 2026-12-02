// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { applyThreadAction, previousFields, autoSettleCandidates, expiredSnoozes, ORGANIZE_FIELDS } from "../shared/thread-lanes.js";
import { DEFAULT_SNOOZE_PRESETS, snoozeKeys } from "../shared/snooze-time.js";
import { localDay } from "../shared/local-day.js";
import { PIN_FIELDS } from "./thread-pins.js";

// Organisation des fils : épingler, régler, mettre en pause, règles automatiques, fils sans projet.
export const DEFAULT_THREAD_SETTINGS = { autoSettleDays: 7, snoozePresets: DEFAULT_SNOOZE_PRESETS, workingSection: true };

export function normalizeThreadSettings(input = {}, current = DEFAULT_THREAD_SETTINGS) {
  const days = input.autoSettleDays === undefined ? current.autoSettleDays : Math.max(0, Math.min(365, Math.round(Number(input.autoSettleDays) || 0)));
  const presets = snoozeKeys(input.snoozePresets === undefined ? current.snoozePresets : input.snoozePresets);
  const workingSection = input.workingSection === undefined ? current.workingSection !== false : Boolean(input.workingSection);
  return { autoSettleDays: days, snoozePresets: presets, workingSection };
}

export class ThreadSettingsStore {
  constructor(file) { this.file = file; this.value = { ...DEFAULT_THREAD_SETTINGS }; }
  async load() {
    try { this.value = normalizeThreadSettings(JSON.parse(await fs.readFile(this.file, "utf8")), DEFAULT_THREAD_SETTINGS); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    return this.value;
  }
  get() { return this.value; }
  async set(input) {
    this.value = normalizeThreadSettings(input, this.value);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, `${JSON.stringify(this.value, null, 2)}\n`, { mode: 0o600 });
    return this.value;
  }
}

// Sous-dossier d'un membre : son brouillon n'est pas dans celui d'un autre.
export const scratchOwner = (profileId) => `@${String(profileId).replace(/[^\w-]+/g, "_").slice(0, 64)}`;

const slug = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "fil";

// Dossier brouillon d'un fil sans projet : <data>/scratch/<date>-<slug>-<id>, ou scratch/<compte>/… pour un membre.
export async function scratchDirectory(dataDir, name, now = new Date(), random = Math.random, owner = null) {
  const id = Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0");
  const folder = path.join(dataDir, "scratch", ...(owner ? [scratchOwner(owner)] : []), `${localDay(now)}-${slug(name)}-${id}`);
  await fs.mkdir(folder, { recursive: true });
  return folder;
}

const pick = (metadata) => Object.fromEntries(ORGANIZE_FIELDS.map((field) => [field, metadata?.[field] ?? (field === "favorite" ? false : null)]));

// canConfigure : les réglages des fils valent pour toute la machine, réservés aux admins.
// pins: per-person pins and order (thread-pins.js); without it everything stays in the session.
export function registerThreadRoutes(app, { store, tmux, owned, visible = () => false, statusOf, settings, pins = null, canConfigure = () => true, now = () => Date.now() }) {
  const viewOf = (profileId, id, metadata) => (pins ? { ...metadata, ...pins.view(profileId, id, metadata) } : metadata);
  async function organize(profileId, ids, action) {
    const results = [];
    const siblings = Object.entries(store.all()).map(([id, metadata]) => viewOf(profileId, id, metadata));
    for (const id of ids) {
      const stored = store.get(id);
      const seen = visible(profileId, id);
      if (!stored || (!seen && !owned(profileId, id))) throw Object.assign(new Error("Agent introuvable."), { statusCode: 404 });
      const current = viewOf(profileId, id, stored);
      let changes = applyThreadAction(current, action, now(), siblings);
      // A personal pin only needs to see the session; anything shared (settle, snooze) needs write access.
      const personalView = Boolean(pins && stored.profileId && stored.profileId !== profileId);
      const sharedChanges = Object.keys(changes).filter((field) => !PIN_FIELDS.includes(field) && (changes[field] ?? null) !== (current[field] ?? null));
      if (!owned(profileId, id) && personalView && !sharedChanges.length) changes = Object.fromEntries(Object.entries(changes).filter(([field]) => PIN_FIELDS.includes(field)));
      else if (!owned(profileId, id)) throw Object.assign(new Error("Cet agent est partagé avec toi en lecture seule."), { statusCode: 403 });
      results.push({ id, previous: previousFields(current, changes), changes });
    }
    const personal = (id) => pins && store.get(id)?.profileId && store.get(id).profileId !== profileId;
    for (const { id, changes } of results) {
      if (!personal(id)) continue;
      const own = Object.fromEntries(Object.entries(changes).filter(([field]) => PIN_FIELDS.includes(field)));
      if (Object.keys(own).length) await pins.set(profileId, id, store.get(id), own);
    }
    const shared = results.map(({ id, changes }) => [id, { ...store.get(id), ...(personal(id) ? Object.fromEntries(Object.entries(changes).filter(([field]) => !PIN_FIELDS.includes(field))) : changes) }]);
    await store.setMany(shared);
    return results.map(({ id, previous }) => ({ id, previous, thread: pick(viewOf(profileId, id, store.get(id))) }));
  }

  app.post("/api/sessions/:id/thread", async (request, response, next) => {
    try { response.json((await organize(request.profile.id, [request.params.id], request.body || {}))[0]); }
    catch (error) { next(error); }
  });
  // Plusieurs fils d'un coup (glisser pour régler, annulation groupée) ; « restore » prend un instantané par fil.
  app.post("/api/threads/organize", async (request, response, next) => {
    try {
      const { ids = [], action = {}, snapshots = null } = request.body || {};
      if (snapshots && typeof snapshots === "object") {
        const results = [];
        for (const [id, snapshot] of Object.entries(snapshots).slice(0, 200)) results.push(...await organize(request.profile.id, [id], { type: "restore", snapshot }));
        return response.json({ results });
      }
      if (!Array.isArray(ids) || !ids.length) throw new Error("Aucun fil choisi.");
      response.json({ results: await organize(request.profile.id, ids.slice(0, 200).map(String), action) });
    } catch (error) { next(error); }
  });
  app.get("/api/thread-settings", (_request, response) => response.json({ settings: settings.get() }));
  app.put("/api/thread-settings", async (request, response, next) => {
    try {
      if (!canConfigure(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
      response.json({ settings: await settings.set(request.body || {}) });
    }
    catch (error) { next(error); }
  });

  // Réveil des pauses échues et règlement automatique des fils inactifs.
  async function sweep() {
    const time = now();
    const sessions = (await tmux.list()).filter((session) => session.managed && store.get(session.id));
    const withState = await Promise.all(sessions.map(async (session) => ({ ...session, ...store.get(session.id), agentStatus: await statusOf(session).catch(() => null) })));
    const woken = expiredSnoozes(withState, time).map((id) => [id, { ...store.get(id), snoozedUntil: null, snoozedAt: null, wokenAt: new Date(time).toISOString() }]);
    const settled = autoSettleCandidates(withState, { days: settings.get().autoSettleDays, now: time }).map((id) => [id, { ...store.get(id), settledAt: new Date(time).toISOString(), settledBy: "auto" }]);
    if (woken.length || settled.length) await store.setMany([...woken, ...settled]);
    return { woken: woken.map(([id]) => id), settled: settled.map(([id]) => id) };
  }
  return { sweep, organize };
}
