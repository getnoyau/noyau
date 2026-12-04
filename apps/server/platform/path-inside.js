// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";

// True when `target` is `root` itself or a path under it; both must already be resolved (absolute, no "..").
export function isInside(root, target) {
  return target === root || target.startsWith(`${root}${path.sep}`);
}
