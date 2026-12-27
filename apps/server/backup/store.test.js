// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { storeContract } from "../test-support/store-contract.js";
import { FolderStore } from "./repository.js";

test("a folder is a store", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await storeContract(new FolderStore(root), () => new FolderStore(root));
});
