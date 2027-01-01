// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Where a piece of work happens, as finely as the project allows: the folder of a file when nothing is nested in it, the
// file itself otherwise. A large folder such as apps/server would make every request wait for every other.
import fs from "node:fs/promises";
import path from "node:path";

const NAMED = /(?<![\w~:.@$}>-])(?:\.?[\w@-][\w.@-]*\/)+[\w.@-]*/g;
// Nearly every change touches these, and Git joins their lines.
const SHARED = /(^|\/)(changelog\.d|locales|i18n|node_modules)\/|\.(json|md|lock)$/i;
const MAX_PLACES = 60;
const WRITES = />|\bsed -i|\btee\b|\bopen\([^)]*["']w|writeFile|write_text|\bgit (?:-C \S+ )?(?:add|mv|rm|apply)\b/;
// Output sent to a log, to nowhere or to another stream writes nothing of the project.
const DISCARDED = /\d?>>?\s*(?:&\d|\/dev\/null|\/(?:private\/)?tmp\/\S+)|[=-]>/g;
// A script that is run is not changed.
const RUN = /\b(?:node|python3?|bash|sh|npx|npm)\s+(?:-\S+\s+)*["']?[\w@~./-]+\.\w+["']?/g;

/** A path inside the project, or inside one of its worktrees, seen from the root of that copy. @param {string[]} roots @param {string} cwd @param {string} file */
function fromRoot(roots, cwd, file) {
  const absolute = path.resolve(cwd, file);
  // The deepest root first: a worktree often lies inside the project's folder.
  const root = [...roots].sort((a, b) => b.length - a.length).find((item) => absolute.startsWith(item + path.sep));
  return root ? path.relative(root, absolute) : null;
}

/** @param {string} root @param {string} folder */
async function isNested(root, folder) {
  const entries = await fs.readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
  return entries.some((entry) => entry.isDirectory() && !entry.name.startsWith("."));
}

/** @param {string} root @param {string[]} files relative to the root */
async function finest(root, files) {
  const kept = [...new Set(files)].filter((file) => file && !SHARED.test(file)).slice(-MAX_PLACES);
  const places = await Promise.all(kept.map(async (file) => {
    const isFolder = (await fs.stat(path.join(root, file)).catch(() => null))?.isDirectory();
    const folder = isFolder ? path.normalize(file).replace(/\/$/, "") : path.dirname(file);
    if (folder !== "." && !await isNested(root, folder)) return `${folder}/`;
    return isFolder ? null : file;
  }));
  return /** @type {string[]} */ ([...new Set(places.filter(Boolean))]);
}

/** @param {{ root: string, roots: string[], cwd: string, files: string[] }} edited */
export async function placesOfFiles({ root, roots, cwd, files }) {
  return finest(root, /** @type {string[]} */ (files.map((file) => fromRoot(roots, cwd, file)).filter(Boolean)));
}

/** Paths a text names, without the folder of the copy they are in. @param {string[]} roots @param {string} text */
function namedIn(roots, text) {
  const relative = [...roots].sort((a, b) => b.length - a.length).reduce((rest, root) => rest.split(`${root}/`).join(""), text);
  return [...new Set(relative.match(NAMED) || [])].filter((name) => !name.includes(".."));
}

/** Names that exist in one of these copies, the project's own folder being asked first. @param {string[]} roots @param {string[]} names */
async function presentOnly(roots, names) {
  const isIn = (/** @type {string} */ root, /** @type {string} */ name) => fs.access(path.join(root, name)).then(() => true, () => false);
  const present = await Promise.all(names.map(async (name) => await isIn(roots[0], name) || (await Promise.all(roots.slice(1).map((root) => isIn(root, name)))).includes(true)));
  return names.filter((_name, index) => present[index]);
}

/** The files and folders a request names, kept only when the project really has them. @param {string} root @param {string} text */
export async function placesInText(root, text) {
  return finest(root, await presentOnly([root], namedIn([root], text).slice(0, MAX_PLACES)));
}

/** Files named by the commands that write some: many agents edit from the terminal.
 * @param {string[]} roots @param {string[]} commands */
export async function filesWritten(roots, commands) {
  const writing = commands.map((command) => command.replace(DISCARDED, "").replace(RUN, "")).filter((command) => WRITES.test(command));
  const own = roots.filter((root, index) => !index || writing.some((command) => command.includes(root)));
  return presentOnly(own, [...new Set(writing.flatMap((command) => namedIn(roots, command)))].filter((name) => path.extname(name) && !SHARED.test(name)).slice(-MAX_PLACES));
}
