// SPDX-License-Identifier: AGPL-3.0-only
// What macOS lets this Noyau read, for the page that walks its owner through it.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { FOLDER_IDS, folderAccess } from "./platform/protected-folders.js";

const execFileAsync = promisify(execFile);
const PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";
const DIRECTORIES = { desktop: "Desktop", documents: "Documents", downloads: "Downloads" };

export function createMacPermissions({ dataDir, paths, access = folderAccess, platform = process.platform, home = os.homedir(), env = process.env, run = execFileAsync, list = (folder) => fs.readdir(folder) }) {
  const file = path.join(dataDir, "mac-permissions.json");
  return {
    async view() {
      if (platform !== "darwin") return { isAvailable: false };
      await access.refresh();
      const used = paths().filter(Boolean);
      // What was allowed once is remembered: a later "no" is something an update or a person took away.
      const before = (await readJsonFile(file, {}, { onUnreadable: "fallback" })).granted || [];
      const items = FOLDER_IDS.map((id) => {
        const state = access.state(id);
        return { id, state, isNeeded: used.some((item) => access.areaOf(item) === id), isLost: (state === "denied" || state === "not-asked") && before.includes(id) };
      });
      const granted = [...new Set([...before, ...items.filter((item) => item.state === "granted").map((item) => item.id)])];
      if (granted.length !== before.length) await writeJsonAtomic(file, { granted });
      // The name macOS shows in its windows: the application when it started this server.
      return { isAvailable: true, name: env.NOYAU_APP_PID ? "Noyau" : "node", items };
    },
    // Reading the folder is what makes macOS ask, on the Mac's own screen. Not awaited: it waits for the answer.
    ask(id) {
      if (platform !== "darwin" || !DIRECTORIES[id]) return false;
      void Promise.resolve(list(path.join(home, DIRECTORIES[id]))).catch(() => {});
      return true;
    },
    async openSettings() {
      if (platform !== "darwin") return false;
      await run("/usr/bin/open", [PANE]);
      return true;
    },
  };
}
