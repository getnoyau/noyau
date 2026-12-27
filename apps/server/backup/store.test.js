// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { storeContract } from "../test-support/store-contract.js";
import { newRecoveryKey } from "./format.js";
import { FolderStore, Repository } from "./repository.js";

test("a folder is a store", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await storeContract(new FolderStore(root), () => new FolderStore(root));
});

test("forgetting a damaged chunk never leaves the good ones of its pack without a copy", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-forget-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new FolderStore(root);
  const recoveryKey = newRecoveryKey();
  const repository = await Repository.create(store, { key: crypto.randomBytes(32), recoveryKey });
  const chunks = [1, 2, 3].map(() => crypto.randomBytes(4096));
  const ids = [];
  for (const chunk of chunks) ids.push(await repository.add(chunk));
  await repository.flush();
  // The first chunk of the pack is damaged on the disk.
  const { pack, offset } = repository.index.get(ids[0]);
  const file = store.file(`packs/${pack.slice(0, 2)}/${pack}`);
  const bytes = await fs.readFile(file);
  bytes[offset + 40] ^= 1;
  await fs.writeFile(file, bytes);
  // The link is cut as the good ones are written again.
  store.put = async () => { throw new Error("cut"); };
  await assert.rejects(repository.forget([ids[0]]), /cut/);
  const reopened = await Repository.open(root, { recoveryKey });
  for (const at of [1, 2]) assert.deepEqual(await reopened.read(ids[at]), chunks[at]);
  // And once the link holds, the good ones move to a new pack and the damaged one is gone.
  delete store.put;
  const again = await Repository.open(store, { recoveryKey });
  await again.forget([ids[0]]);
  const after = await Repository.open(root, { recoveryKey });
  assert.equal(after.has(ids[0]), false);
  for (const at of [1, 2]) assert.deepEqual(await after.read(ids[at]), chunks[at]);
});
