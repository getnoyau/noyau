// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { onVoiceFeed, updateVoiceFeed, voiceFeed } from "./voice-feed.js";

test("the voice feed notifies its readers and keeps a stable value between updates", () => {
  let calls = 0;
  const stop = onVoiceFeed(() => { calls += 1; });
  updateVoiceFeed((current) => ({ ...current, partial: "open at" }));
  assert.equal(voiceFeed().partial, "open at");
  assert.equal(voiceFeed(), voiceFeed());
  stop();
  updateVoiceFeed(() => ({ partial: "", events: [] }));
  assert.equal(calls, 1);
});
