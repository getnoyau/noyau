// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createSocketCut } from "../../web/src/socket-cut.js";
import { readSocketCut } from "./socket-cut.js";

const read = (query, uptimeMs = 1e9) => readSocketCut(new URLSearchParams(query), { uptimeMs });

test("only known causes and a bounded duration reach the log", () => {
  assert.deepEqual(read("cut=heartbeat&cutMs=6000"), { cause: "heartbeat", cutMs: 6000 });
  assert.equal(read("cut=my+private+words&cutMs=6000"), null);
  assert.equal(read("cut=network&cutMs=6000x"), null);
  assert.equal(read("cols=80"), null);
  assert.equal(read("cut=network&cutMs=999999999999", 1e12).cutMs, 7 * 24 * 3600_000);
  assert.equal(read("cut=network&cutMs=6000", 2000).cause, "server");
});

test("the first cause of a cut is kept until the link is back, and time behind another app is the background's", () => {
  let nowMs = 1_000;
  const cut = createSocketCut({ now: () => nowMs });
  assert.deepEqual(cut.query(), {});
  cut.begin("heartbeat"); nowMs += 3_000; cut.begin("network");
  assert.deepEqual(read(cut.query()), { cause: "heartbeat", cutMs: 3_000 });
  cut.end();
  assert.deepEqual(cut.query(), {});
  cut.hidden(); nowMs += 60_000; cut.begin("network"); cut.visible(); nowMs += 500;
  assert.deepEqual(read(cut.query()), { cause: "background", cutMs: 60_500 });
  cut.end(); cut.begin("network"); nowMs += 2_000; cut.hidden(); nowMs += 60_000; cut.visible();
  assert.deepEqual(read(cut.query()), { cause: "network", cutMs: 2_000 });
});
