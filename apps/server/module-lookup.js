// SPDX-License-Identifier: AGPL-3.0-only
// Finds a module by full id, by manifest id (live ids are "<project>--<manifest id>") or by name.
export function findModule(modules, name) {
  const wanted = String(name ?? "").toLowerCase();
  if (!wanted) return null;
  return modules.find((module) => module.id === name)
    || modules.find((module) => module.id.toLowerCase().endsWith(`--${wanted}`))
    || modules.find((module) => module.name.toLowerCase() === wanted)
    || null;
}
