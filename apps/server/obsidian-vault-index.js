// SPDX-License-Identifier: AGPL-3.0-only
// Name resolution in a vault the way Obsidian does it: [[Note]], [[folder/Note]], ![[image.png]].
import path from "node:path";
import { dirOf, isNote, lower, stem } from "./obsidian-markdown.js";

// Key a file is found by: the note name without ".md", or the attachment file name.
function nameKey(file) {
  return lower(isNote(file) ? stem(file) : path.posix.basename(file));
}

// Same folder first, then the shortest path, then alphabetical.
function byCloseness(fromDir) {
  return (a, b) => Number(dirOf(b) === fromDir) - Number(dirOf(a) === fromDir)
    || a.split("/").length - b.split("/").length
    || a.localeCompare(b);
}

export class VaultIndex {
  constructor(paths) {
    this.byName = new Map();
    this.byPath = new Map();
    for (const file of paths) this.add(file);
  }

  add(file) {
    this.byPath.set(lower(file), file);
    const key = nameKey(file);
    if (!this.byName.has(key)) this.byName.set(key, []);
    if (!this.byName.get(key).includes(file)) this.byName.get(key).push(file);
  }

  remove(file) {
    this.byPath.delete(lower(file));
    const key = nameKey(file);
    const list = (this.byName.get(key) || []).filter((item) => item !== file);
    if (list.length) this.byName.set(key, list);
    else this.byName.delete(key);
  }

  // Target "Note", "folder/Note" or "image.png"; `note` says which kind of file is wanted.
  resolve(target, fromDir = "", note = true) {
    const clean = String(target || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!clean) return null;
    const withExt = note && !isNote(clean) ? `${clean}.md` : clean;
    const exact = this.byPath.get(lower(withExt)) || this.byPath.get(lower(clean));
    if (exact) return exact;
    const key = lower(path.posix.basename(note ? clean.replace(/\.md$/i, "") : clean));
    const hasFolder = clean.includes("/");
    const candidates = (this.byName.get(key) || []).filter((file) => {
      if (note !== isNote(file)) return false;
      return !hasFolder || lower(file).endsWith(lower(withExt));
    });
    if (!candidates.length) return null;
    return candidates.sort(byCloseness(fromDir))[0];
  }

  // Path relative to a folder ("../img/a.png"), as Markdown links write it.
  relative(target, fromDir) {
    const parts = [];
    for (const part of [...(fromDir ? fromDir.split("/") : []), ...target.split("/")]) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return this.byPath.get(lower(parts.join("/"))) || null;
  }

  // Shortest name that designates the file unambiguously.
  shortName(file) {
    const isUnique = (this.byName.get(nameKey(file)) || []).length <= 1;
    if (isNote(file)) return isUnique ? stem(file) : file.replace(/\.md$/i, "");
    return isUnique ? path.posix.basename(file) : file;
  }
}
