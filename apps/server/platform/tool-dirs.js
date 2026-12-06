// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import path from "node:path";

// Folders holding tmux and git on the PATH that ran « noyau service install »: a service starts with a minimal PATH.
export function toolDirs(names = ["tmux", "git"], envPath = process.env.PATH || "") {
  const dirs = [];
  for (const name of names) {
    for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
      try {
        fs.accessSync(path.join(dir, name), fs.constants.X_OK);
        dirs.push(dir);
        break;
      } catch {}
    }
  }
  return dirs;
}
