// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// macOS caps the path of a Unix socket at 104 bytes and its temporary folder alone takes 48, plus the one of the npm test
// run: tmux then answers "File name too long". The run's own folder on Linux stays under this length and is kept.
const LONGEST_BASE = 40;

/** A new folder short enough for a tmux socket. The test removes it, once its tmux server is closed. @param {string} prefix */
export const shortTmpDir = (prefix) => fs.mkdtemp(path.join(os.tmpdir().length > LONGEST_BASE ? "/tmp" : os.tmpdir(), prefix));
