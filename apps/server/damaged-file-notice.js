// SPDX-License-Identifier: AGPL-3.0-only
// A settings file that could not be read: Noyau starts without it, and every administrator is told where the copy is.
import path from "node:path";
import { logEvent, swallow } from "./observability.js";

/** @returns {(damage: { file: string, aside: string | null, error: Error }) => void} the `onAside` of readJsonFile */
export function createDamagedFileReporter({ adminIds, notify, log = logEvent }) {
  return ({ file, aside, error }) => {
    const name = path.basename(file);
    log("error", "settings_file_damaged", { file, copy: aside, message: error.message });
    // The path comes first: the inbox shortens long texts.
    const body = aside
      ? `Its content was kept in ${aside}. Noyau started with these settings empty: set them up again, or repair the copy, rename it back to ${name} and restart Noyau.`
      : `Noyau started without ${file} and could not move it aside. Check the permissions of this file and its folder before you change these settings.`;
    for (const id of adminIds()) void Promise.resolve(notify(id, { kind: "storage", level: "alert", title: `A settings file could not be read: ${name}`, body, group: `damaged-file:${file}` })).catch(swallow("damaged-file.notify"));
  };
}
