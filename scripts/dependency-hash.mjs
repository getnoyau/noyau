// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

/** Same dependencies, same hash: the release version, bumped by every commit, does not count. */
export function dependencyHash(lockText) {
  const lock = JSON.parse(lockText);
  delete lock.version;
  if (lock.packages?.[""]) delete lock.packages[""].version;
  return crypto.createHash("sha256").update(JSON.stringify(lock)).digest("hex");
}
