// SPDX-License-Identifier: AGPL-3.0-only
// Was this module started by `node <file>`, rather than imported? Node resolves links in import.meta.url but not in
// process.argv[1]: compared as they are, a script started through a linked folder (macOS temp folders, a linked install)
// ends without a word. ESLint refuses process.argv[1] elsewhere. The merge gate copies this file alone: no relative import here.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** @param {string} moduleUrl the caller's import.meta.url */
export function isMainScript(moduleUrl, startedFile = process.argv[1]) {
  if (!startedFile) return false;
  // `node -e code word` puts a word there, not a file.
  try { return fs.realpathSync(startedFile) === fs.realpathSync(fileURLToPath(moduleUrl)); } catch { return false; }
}
