// SPDX-License-Identifier: AGPL-3.0-only
// What a Repository needs from a store, checked through the repository itself. Every store runs it: the folder today,
// the paired Noyau next.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { newRecoveryKey } from "../backup/format.js";
import { Repository } from "../backup/repository.js";
import { prune } from "../backup/run.js";

const DAY = 86_400_000;
const manifest = (createdAt, chunks) => ({ createdAt, status: "complete", files: [{ r: "data", p: "a", s: 1, c: chunks }] });

/** `store` is empty at the start; `again()` returns another client of the same content. */
export async function storeContract(store, again = () => store) {
  const key = crypto.randomBytes(32), recoveryKey = newRecoveryKey();
  assert.equal(await Repository.describe(store), null);
  const repository = await Repository.create(store, { key, recoveryKey });
  await assert.rejects(Repository.create(again(), { key, recoveryKey }), { code: "exists" });

  const release = await repository.lock();
  await assert.rejects((await Repository.open(again(), { key })).lock(), { code: "busy" });
  await release();
  await (await repository.lock())();

  const small = crypto.randomBytes(64), attachment = crypto.randomBytes(64), dead = crypto.randomBytes(5000);
  const kept = await repository.add(small), single = await repository.add(attachment, { single: true }), old = await repository.add(dead);
  const long = 40 * DAY;
  const first = await repository.writeSnapshot(manifest(new Date(Date.now() - 2 * long).toISOString(), [old]));
  const second = await repository.writeSnapshot(manifest(new Date().toISOString(), [kept]));
  assert.deepEqual(await repository.check({ all: true }), []);

  // Another client reads everything back, by recovery key alone.
  const reader = await Repository.open(again(), { recoveryKey });
  assert.deepEqual(await reader.read(kept), small);
  assert.deepEqual(await reader.read(single, true), attachment);
  assert.deepEqual(await reader.listSnapshots(), [first, second].sort());
  assert.equal(await store.range(`packs/00/${"0".repeat(32)}`, 0, 4), null);
  assert.equal(await store.get("snapshots/absent"), null);
  assert.deepEqual(await store.list("damaged"), []);

  // A damaged version is set aside and dated: nothing it used is freed while it waits.
  await store.put("snapshots/19990101T000000Z-bad", "not a sealed manifest");
  await prune(repository);
  assert.deepEqual(await store.list("damaged"), ["19990101T000000Z-bad"]);
  assert.equal(await repository.keepsForDamaged(), true);
  assert.equal(await repository.keepsForDamaged(new Date(Date.now() + long)), false);
}
