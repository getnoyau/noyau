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
