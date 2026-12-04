// SPDX-License-Identifier: AGPL-3.0-only
// Screenshot paths: the test's own output folder unless a capture folder is given.
import path from "node:path";
import { test } from "@playwright/test";

export function shotPath(name, dir = "") {
  return dir ? path.join(dir, name) : test.info().outputPath(name);
}
