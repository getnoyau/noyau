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

// Former Budget module → storage of noyau-budget, per account: finance.json → « finance », enable-banking.json →
// « banking » without its private key, provider-state « finance-insights(:<account>) » → « insights ». The private key,
// from the file or from NOYAU_ENABLE_BANKING_* (primary account), goes to the account's sealed secrets only.
// finance-categories.json and finance-banks.json → instance storage « categories » and « banks ».
const BANKING_KEY_SECRET = "enable-banking.key";
export async function importBudgetData({ dataDir, primaryProfileId, env = process.env }) {
  const shared = {}, accounts = {}, secrets = {}, files = [];
  const insights = (await readJson(path.join(dataDir, "provider-state.json"))) || {};
  const profileIds = await fs.readdir(path.join(dataDir, "profiles"), { withFileTypes: true })
    .then((entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)).catch(() => []);
  const sources = [
    ...(primaryProfileId ? [{ profileId: primaryProfileId, dir: dataDir, insightsKey: "finance-insights" }] : []),
    ...profileIds.filter((id) => id !== primaryProfileId).map((id) => ({ profileId: id, dir: path.join(dataDir, "profiles", id), insightsKey: `finance-insights:${id}` })),
  ];
  for (const { profileId, dir, insightsKey } of sources) {
    const values = {};
    const financeFile = path.join(dir, "finance.json");
    const finance = await readJson(financeFile);
    if (finance && typeof finance === "object") { values.finance = finance; files.push(financeFile); }
    const bankingFile = path.join(dir, "enable-banking.json");
    const banking = await readJson(bankingFile);
    if (banking && typeof banking === "object") {
      const { privateKey, ...config } = banking.config && typeof banking.config === "object" ? banking.config : {};
      if (typeof privateKey === "string" && privateKey.trim()) (secrets[profileId] ||= {})[BANKING_KEY_SECRET] = privateKey;
      values.banking = banking.config ? { ...banking, config } : banking;
      files.push(bankingFile);
    }
    if (insights[insightsKey] && typeof insights[insightsKey] === "object") values.insights = insights[insightsKey];
    if (Object.keys(values).length) accounts[profileId] = values;
  }
  // The former instance-wide fallback configuration, used when the primary account had none of its own.
  const { NOYAU_ENABLE_BANKING_APP_ID: appId, NOYAU_ENABLE_BANKING_PRIVATE_KEY: key, NOYAU_ENABLE_BANKING_REDIRECT_URL: redirectUrl } = env;
  if (primaryProfileId && appId && key && redirectUrl && !secrets[primaryProfileId]?.[BANKING_KEY_SECRET]) {
    (secrets[primaryProfileId] ||= {})[BANKING_KEY_SECRET] = key;
    const account = accounts[primaryProfileId] ||= {};
    account.banking ||= {};
    if (!account.banking.config) account.banking = { ...account.banking, config: { appId, redirectUrl, updatedAt: new Date().toISOString() } };
  }
  const categoriesFile = path.join(dataDir, "finance-categories.json");
  const categories = await readJson(categoriesFile);
  if (categories && typeof categories === "object" && !Array.isArray(categories)) { shared.categories = categories; files.push(categoriesFile); }
  const banksFile = path.join(dataDir, "finance-banks.json");
  const banks = await readJson(banksFile);
  if (Array.isArray(banks)) { shared.banks = banks; files.push(banksFile); }
  return { shared, accounts, secrets, files };
}
