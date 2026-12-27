// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Every change a restore makes is written down before it is made, so that a failure or a crash puts today's files
// back. Nothing is ever moved onto something that exists.
import fs from "node:fs/promises";
import path from "node:path";

const missing = (error) => { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; return null; };
export const present = async (file) => Boolean(await fs.lstat(file).catch(missing));
const taken = (file) => Object.assign(new Error(`Something is already at ${file}`), { code: "EEXIST" });

/** Renames without ever replacing; across disks, the copy takes its final name only once it is whole. */
export async function move(from, to) {
  if (await present(to)) throw taken(to);
  try { await fs.rename(from, to); } catch (error) {
    if (error.code !== "EXDEV") throw error;
    const part = `${to}.moving`;
    await fs.rm(part, { recursive: true, force: true });
    await fs.cp(from, part, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    await fs.rename(part, to);
    await fs.rm(from, { recursive: true, force: true });
  }
}

/** Replaces a file in one step, so it is never seen half written. */
async function writeWhole(target, content, mode) {
  const part = `${target}.moving`;
  await fs.writeFile(part, content, { mode });
  await fs.rename(part, target);
}

/**
 * @param {string} file
 * @param {{ step?: (label: string) => unknown }} [options] `step` is called around each change, for failure tests.
 */
export async function openJournal(file, { step = () => {} } = {}) {
  const text = await fs.readFile(file, "utf8").catch(missing);
  const entries = [];
  // Bytes made of whole lines. A line cut by a crash or a full disk is the last one, and its change was not made yet.
  let length = 0;
  for (const line of (text || "").split("\n").slice(0, -1)) {
    try { entries.push(JSON.parse(line)); } catch { break; }
    length += Buffer.byteLength(line) + 1;
  }
  const append = async (entry) => {
    const line = `${JSON.stringify(entry)}\n`;
    const handle = await fs.open(file, "a", 0o600);
    try {
      // What a failed write left behind is cut off first, or this line would be glued to it and lost.
      await handle.truncate(length);
      await handle.writeFile(line);
      await handle.sync();
    } finally { await handle.close(); }
    length += Buffer.byteLength(line);
    entries.push(entry);
  };
  const around = async (label, entry, change) => {
    await append(entry);
    await step(`before ${label}`);
    await change();
    await step(`after ${label}`);
  };

  const makeDir = async (dir) => {
    const absent = [];
    for (let at = dir; !(await present(at)); at = path.dirname(at)) absent.unshift(at);
    for (const next of absent) await around("mkdir", { t: "mkdir", dir: next }, () => fs.mkdir(next, { mode: 0o700 }));
  };

  const undo = async (entry) => {
    if (entry.t === "mkdir") return fs.rmdir(entry.dir).catch((error) => { if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error; });
    if (entry.t === "aside") {
      await fs.rm(`${entry.to}.moving`, { recursive: true, force: true });
      if (!(await present(entry.to))) return;
      // Nothing of ours is left there by now; whatever is, is kept beside the set-aside copy.
      if (await present(entry.from)) await move(entry.from, `${entry.to}.unexpected`);
      return move(entry.to, entry.from);
    }
    if (entry.t === "place") {
      await fs.rm(`${entry.to}.moving`, { force: true });
      return fs.rm(entry.to, { force: true }).catch(missing);
    }
    if (entry.t === "rewrite") {
      await fs.rm(`${entry.target}.moving`, { force: true });
      if (!entry.copy) return fs.rm(entry.target, { force: true });
      if (!(await present(entry.copy))) return;
      await writeWhole(entry.target, await fs.readFile(entry.copy), entry.mode);
      return fs.rm(entry.copy);
    }
  };

  return {
    started: entries.length > 0,
    committed: () => entries.find((entry) => entry.t === "commit") || null,
    begin: () => append({ t: "begin" }),
    commit: (report) => append({ t: "commit", report }),
    async setAside(from, to) {
      if (!(await present(from))) return;
      await makeDir(path.dirname(to));
      if (await present(to)) throw taken(to);
      await around("aside", { t: "aside", from, to }, () => move(from, to));
    },
    /** Puts a staged file, or a link, where nothing is. */
    async place(to, { from, link }) {
      await makeDir(path.dirname(to));
      if (await present(to)) throw taken(to);
      await around("place", { t: "place", to }, () => (link === undefined ? move(from, to) : fs.symlink(link, to)));
    },
    /** Changes a file in place, keeping today's version at `copy`. */
    async rewrite(target, copy, content, mode) {
      await makeDir(path.dirname(target));
      const kept = await present(target);
      if (kept) {
        await makeDir(path.dirname(copy));
        await fs.copyFile(target, copy, fs.constants.COPYFILE_EXCL);
      }
      await around("rewrite", { t: "rewrite", target, copy: kept ? copy : null, mode }, () => writeWhole(target, content, mode));
    },
    /** Undoes every change, newest first. Safe to run again after a crash in the middle of it. */
    async rollback() {
      const done = new Set(entries.filter((entry) => entry.t === "undone").map((entry) => entry.i));
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (done.has(i) || ["begin", "commit", "undone"].includes(entries[i].t)) continue;
        await step("before undo");
        await undo(entries[i]);
        await step("after undo");
        // Stop rather than go on unrecorded: redoing the last change is harmless, redoing older ones is not.
        await append({ t: "undone", i });
      }
    },
  };
}
