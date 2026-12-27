// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Old absolute paths → the same place on this machine. Shared by the backup restore and the move detected at start.
const PATH_KEY = /(path|cwd|root|dir|directory|folder|file|workdir|worktree)s?$/i;
export const isPathKey = (key) => PATH_KEY.test(key);
export const claudeSlug = (value) => value.replace(/[^a-zA-Z0-9]/g, "-");

/** Old absolute path → the same place on this machine (another user name, another system). */
export function createMapping(from, to) {
  const pairs = ["dataDir", "workspaceRoot", "home"]
    .filter((name) => from[name] && to[name])
    .map((name) => [from[name], to[name]])
    .sort((a, b) => b[0].length - a[0].length);
  const map = (value) => {
    for (const [old, next] of pairs) {
      if (value !== old && !value.startsWith(`${old}/`)) continue;
      // A transcript path also names its Claude project folder after the old path.
      return `${next}${value.slice(old.length)}`.replace(/(claude[^\n]*\/projects\/)([^/]+)/, (_, head, folder) => `${head}${map.slug(folder)}`);
    }
    return value;
  };
  // Engine folders named after a path (Claude's project folders).
  map.slug = (name) => {
    for (const [old, next] of pairs) {
      const prefix = claudeSlug(old);
      if (name === prefix || name.startsWith(`${prefix}-`)) return `${claudeSlug(next)}${name.slice(prefix.length)}`;
    }
    return name;
  };
  map.changes = pairs.some(([old, next]) => old !== next);
  return map;
}

/** Rewrites the structured path fields of a JSON value; other text, messages included, is left as written. */
export function mapPathFields(value, map, key = "", isPath = isPathKey) {
  if (typeof value === "string") return isPath(key) ? map(value) : value;
  if (Array.isArray(value)) return value.map((item) => mapPathFields(item, map, key, isPath));
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([name, item]) => {
    const next = name.startsWith("/") ? map(name) : name;
    // An entry already written for the new place is the newer one.
    return next !== name && Object.hasOwn(value, next) ? [name, mapPathFields(item, map, name, isPath)] : [next, mapPathFields(item, map, name, isPath)];
  });
  return Object.fromEntries(entries);
}
