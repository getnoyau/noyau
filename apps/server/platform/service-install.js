// SPDX-License-Identifier: AGPL-3.0-only
// `noyau service install` over a service file: Noyau's own part is brought up to date, the person's stays, a copy first.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { keepCopy, replaceFile } from "./service-file.js";

export const isNode = (program) => /^node[\d.]*$/.test(path.basename(program));
export const isServerScript = (argument) => /^(?:.*\/)?server\/index\.js$/.test(argument);
/** What may be shown of an argument the person added: its name, its value may be private. */
export const argumentName = (argument) => argument.startsWith("-") ? argument.split("=")[0] : "an argument";

// The person's order stays: it decides which tool the agents get.
export function mergePath(current, wanted) {
  const have = current.split(":").filter(Boolean);
  const missing = wanted.split(":").filter((folder) => !have.includes(folder));
  const [node] = wanted.split(":");
  return [...missing.filter((folder) => folder === node), ...have, ...missing.filter((folder) => folder !== node)].join(":");
}

/**
 * Writes the file and starts the service with it. `replaced`: variables whose setting was just chosen, so they go.
 * `unit`: { render, isOwn, merge, environmentOf } of launchd or systemd. The old file comes back when the start fails.
 */
export async function writeService({ file, options, home = os.homedir(), unit, start }) {
  const original = await fs.readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (original !== null && !unit.isOwn(original) && !options.force) throw new Error(`${file} already exists and was not created by Noyau. Run again with --force to replace it.`);
  const fresh = unit.render({ ...options, home });
  if (original === null) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, fresh);
    await start();
    return { copy: null, kept: [], oldDataDir: null };
  }
  const { text, kept } = options.force ? { text: fresh, kept: [] } : unit.merge(original, fresh, options.replaced || []);
  const formerDataDir = unit.environmentOf(original).NOYAU_DATA_DIR || null;
  const dataDir = options.dataDir || formerDataDir || path.join(home, ".noyau", "data");
  const copy = text === original ? null : await keepCopy(dataDir, file);
  try {
    if (copy) await replaceFile(file, text);
    await start();
  } catch (error) {
    if (!copy) throw error;
    await replaceFile(file, original);
    const isBack = await start().then(() => true, () => false);
    throw new Error(`The service did not start (${error.message}). Its file is back as it was${isBack ? "" : ": run noyau service restart"}.`, { cause: error });
  }
  return { copy, kept, oldDataDir: formerDataDir && options.dataDir && formerDataDir !== options.dataDir ? formerDataDir : null };
}

/** The variables the installed service gives to the server of this data folder; {} for any other folder. */
export async function serviceVariables(service, dataDir, { home = os.homedir() } = {}) {
  const variables = await installedVariables(service, { home });
  return variables.NOYAU_DATA_DIR && path.resolve(variables.NOYAU_DATA_DIR) === path.resolve(dataDir) ? variables : {};
}

/** The data folder of the service Noyau installed, or null: a reinstall must not start on an empty one. */
export async function serviceDataDir(service, { home = os.homedir() } = {}) {
  const folder = (await installedVariables(service, { home })).NOYAU_DATA_DIR;
  // systemd's %h and the like are not ours to work out.
  return folder && path.isAbsolute(folder) && !folder.includes("%") ? folder : null;
}

async function installedVariables(service, { home }) {
  if (!service?.environmentOf) return {};
  const text = await fs.readFile(service.unitPath({ home }), "utf8").catch(() => null);
  return text !== null && service.isOwn(text) ? service.environmentOf(text) : {};
}
