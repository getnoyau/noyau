// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Minimal SemVer versions (x.y.z[-pre]), apart from the plugin manifest: the web app compares versions before its first paint.
export function parseVersion(text) {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?(?:\+[0-9A-Za-z.-]{1,40})?$/.exec(String(text || "").trim());
  return match ? { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] || "" } : null;
}

export function compareVersions(a, b) {
  const left = typeof a === "string" ? parseVersion(a) : a, right = typeof b === "string" ? parseVersion(b) : b;
  for (const key of ["major", "minor", "patch"]) if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}
