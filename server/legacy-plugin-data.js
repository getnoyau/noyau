// SPDX-License-Identifier: AGPL-3.0-only
// Data of former built-in modules, read once when their catalogue plugin is installed (PluginService.importLegacyData).
// TODO remove after store review 0.285, with LEGACY_MODULES' prefix and toolAliases.
import fs from "node:fs/promises";
import path from "node:path";

const readJson = async (file) => { try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { return null; } };

// calendar-subscriptions.json → instance storage « subscriptions » of noyau-calendar; a subscription without owner
// belonged to the primary account, as the former module read it.
export async function importCalendarData({ dataDir, primaryProfileId }) {
  const file = path.join(dataDir, "calendar-subscriptions.json");
  const list = await readJson(file);
  if (!Array.isArray(list)) return {};
  const subscriptions = list.filter((item) => item && typeof item === "object" && item.id && item.url)
    .map((item) => ({ ...item, profileId: item.profileId || primaryProfileId, enabled: item.enabled !== false }))
    .filter((item) => item.profileId);
  return { shared: { subscriptions }, files: [file] };
}

// Former Courses module → storage of noyau-groceries:
// groceries.json (one entry per household owner, plus the sharing map) → « household:<owner> » and « members »;
// paired phones → devices of the plugin (hashes only); recipe-import-jobs.json → « jobs:<account> »;
// groceries-prices.json → « priceBook »; groceries-region.json or NOYAU_GROCERY_POSTCODES → « region ».
const SHARING = "__grocery_sharing__";
export async function importGroceriesData({ dataDir, env = process.env, now = Date.now() }) {
  const shared = {}, devices = [], files = [];
  const lists = path.join(dataDir, "groceries.json");
  const saved = await readJson(lists);
  if (saved && typeof saved === "object") {
    files.push(lists);
    const members = saved[SHARING]?.members && typeof saved[SHARING].members === "object" ? saved[SHARING].members : {};
    for (const [ownerId, entry] of Object.entries(saved)) {
      if (ownerId === SHARING || !entry || typeof entry !== "object") continue;
      for (const device of Array.isArray(entry.devices) ? entry.devices : []) devices.push({ ...device, profileId: ownerId, label: device.name });
      // A member's own entry only held their paired phones: their list lives with the household owner.
      if (!entry.state || typeof entry.state !== "object" || members[ownerId] && members[ownerId] !== ownerId) continue;
      const state = structuredClone(entry.state);
      // The former module rated every imported recipe « favorite » on load; done here once instead.
      if (Array.isArray(state.customRecipes)) {
        state.preferences ||= {};
        const unrated = state.customRecipes.filter((recipe) => recipe?.id && !Object.hasOwn(state.preferences, recipe.id));
        if (unrated.length) {
          for (const recipe of unrated) state.preferences[recipe.id] = "favorite";
          state.revision = (Number(state.revision) || 0) + 1;
          state.updatedAt = new Date(now).toISOString();
        }
      }
      shared[`household:${ownerId}`] = { state, seen: Array.isArray(entry.seen) ? entry.seen.slice(-5000) : [] };
    }
    if (Object.keys(members).length) shared.members = members;
  }
  const jobsFile = path.join(dataDir, "recipe-import-jobs.json");
  const jobs = await readJson(jobsFile);
  if (jobs && typeof jobs === "object") {
    files.push(jobsFile);
    for (const [profileId, entry] of Object.entries(jobs)) {
      const list = Array.isArray(entry?.jobs) ? entry.jobs.filter((job) => job?.id && job.url).slice(-20) : [];
      if (list.length) shared[`jobs:${profileId}`] = { jobs: list.map((job) => job.status === "loading" ? { ...job, status: "queued" } : job) };
    }
  }
  const pricesFile = path.join(dataDir, "groceries-prices.json");
  const book = (await readJson(pricesFile))?.book;
  if (book && typeof book === "object") { shared.priceBook = book; files.push(pricesFile); }
  const regionFile = path.join(dataDir, "groceries-region.json");
  const region = await readJson(regionFile);
  const fromEnv = String(env.NOYAU_GROCERY_POSTCODES || "").split(",").map((value) => value.trim()).filter((value) => /^\d{1,5}$/.test(value));
  if (fromEnv.length) shared.region = { postcodePrefixes: fromEnv };
  else if (Array.isArray(region?.postcodePrefixes)) shared.region = { postcodePrefixes: region.postcodePrefixes.map(String) };
  if (region) files.push(regionFile);
  return { shared, devices, files };
}
