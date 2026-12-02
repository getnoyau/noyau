// SPDX-License-Identifier: AGPL-3.0-only
// A damaged key file stops the store instead of being replaced: the sealed secrets stay recoverable from a backup.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SecretBox } from "./secret-box.js";

test("SecretBox creates a 0600 key once, and refuses a damaged one without overwriting it", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-secretbox-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "secret.key");
  const box = new SecretBox(file);
  await box.load();
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const sealed = box.seal("jeton");
  const again = new SecretBox(file);
  await again.load();
  assert.equal(again.open(sealed), "jeton");

  const damaged = (await fs.readFile(file)).subarray(0, 20);
  await fs.writeFile(file, damaged);
  await assert.rejects(new SecretBox(file).load(), { code: "SECRET_KEY_INVALID" });
  assert.deepEqual(await fs.readFile(file), damaged, "the damaged key is left in place");
});
