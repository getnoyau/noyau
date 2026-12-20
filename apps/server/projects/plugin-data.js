// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Data the project's own agents and scripts leave for a plugin: <project>/.noyau/plugins/<plugin id>.json.
import fs from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ID } from "../../../packages/shared/plugin-manifest.js";
import { readPlainFile } from "./project-walk.js";

const MAX_BYTES = 2 * 1024 * 1024;

const fail = (/** @type {string} */ message, /** @type {number} */ statusCode) => Object.assign(new Error(message), { statusCode });

/**
 * The first folder of the project that holds the file wins.
 * @param {string[]} roots
 * @param {string} pluginId
 * @returns {Promise<{ data: unknown, updatedAt: string | null }>}
 */
export async function readPluginData(roots, pluginId) {
  if (!PLUGIN_ID.test(pluginId)) throw fail("Unknown plugin.", 404);
  for (const root of roots) {
    const base = await fs.realpath(root).catch(() => null);
    if (!base) continue;
    const file = path.join(base, ".noyau", "plugins", `${pluginId}.json`);
    // A link anywhere on the way could lead out of the project.
    if (await fs.realpath(file).catch(() => null) !== file) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    if (stat.size > MAX_BYTES) throw fail(`.noyau/plugins/${pluginId}.json is larger than 2 MB.`, 413);
    try {
      return { data: JSON.parse(await readPlainFile(file, MAX_BYTES)), updatedAt: stat.mtime.toISOString() };
    } catch {
      throw fail(`.noyau/plugins/${pluginId}.json is not valid JSON.`, 422);
    }
  }
  return { data: null, updatedAt: null };
}
