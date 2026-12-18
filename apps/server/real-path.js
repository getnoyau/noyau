// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import fs from "node:fs";
import path from "node:path";

// Canonical path at check time: symlinks resolved, even when the tail does not exist yet (its deepest existing ancestor is resolved).
export function canonicalPath(value, realpath = fs.realpathSync, hops = 0) {
  const absolute = path.resolve(String(value));
  const tail = [];
  let current = absolute;
  for (;;) {
    try {
      return path.join(realpath(current), ...tail.reverse());
    } catch {
      // Dangling symlink: follow where it points, so a link to a not-yet-created folder is judged by its target.
      let link = null;
      try { link = fs.readlinkSync(current); } catch {}
      if (link !== null && hops < 40) return canonicalPath(path.join(path.resolve(path.dirname(current), link), ...tail.reverse()), realpath, hops + 1);
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

export const insidePath = (child, parent) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

// Both sides resolved: a symlink inside the parent that points elsewhere is outside.
export const realInside = (child, parent) => Boolean(child) && Boolean(parent) && insidePath(canonicalPath(child), canonicalPath(parent));
