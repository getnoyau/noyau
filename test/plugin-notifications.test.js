// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { runNoyauCall } from "../apps/server/plugins/capabilities.js";

function bench({ profileId = "lea", granted = ["notifications"] } = {}) {
  const feed = [];
  const notify = async (profile, entry) => {
    if (entry.tag && feed.some(([, item]) => item.tag === entry.tag)) return null;
    feed.push([profile, entry]);
    return entry;
  };
  return { feed, send: (args) => runNoyauCall({ pluginId: "demo", pluginName: "Demo", views: ["main"], profileId, granted, notify }, { name: "notify", args }) };
}

test("ctx.noyau.notify: the same tag enters once, and nobody is notified without an account or the permission", async () => {
  const { feed, send } = bench();
  assert.equal((await send({ title: "x", tag: "post-42" })).sent, true);
  assert.equal((await send({ title: "x", tag: "post-42" })).sent, false);
  assert.deepEqual(feed.map(([, { tag }]) => tag), ["plugin:demo:post-42"]);
  const background = bench({ profileId: null });
  assert.deepEqual([await background.send({ title: "x" }), background.feed], [{ sent: false }, []]);
  await assert.rejects(bench({ granted: [] }).send({ title: "x" }), { code: "permission-denied" });
});
