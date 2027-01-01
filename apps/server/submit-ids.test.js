// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SubmitIds } from "./submit-ids.js";

async function folder(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-submit-ids-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return path.join(directory, "submitted-ids.json");
}

test("one submitId is typed once, whichever way comes first, also at the same time and after a restart", async (t) => {
  const file = await folder(t);
  const ids = new SubmitIds({ file });
  const first = await ids.claim("agent", "pending-1");
  const second = ids.claim("agent", "pending-1");
  await first.settle(true);
  assert.equal(await second, null);
  assert.equal(await new SubmitIds({ file }).claim("agent", "pending-1"), null);
  assert.ok(await ids.claim("other", "pending-1"), "another agent's id is its own");
});

test("a refused message can be sent again, and one saved before a restart cannot", async (t) => {
  const file = await folder(t);
  const ids = new SubmitIds({ file });
  const refused = await ids.claim("agent", "a");
  await refused.keep();
  const waiting = ids.claim("agent", "a");
  await refused.settle(false);
  const again = await waiting;
  assert.ok(again);
  // Noyau stops while typing: the outbox holds the message and will type it.
  await again.keep();
  assert.equal(await new SubmitIds({ file }).claim("agent", "a"), null);
});
