// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { runNoyauCall } from "../apps/server/plugins/capabilities.js";
import { runTarget } from "../apps/web/src/playbook-links.js";

function bench({ profileId = "lea", granted = ["notifications"] } = {}) {
  const feed = [];
  const notify = async (profile, entry) => {
    if (entry.tag && feed.some(([, item]) => item.tag === entry.tag)) return null;
    feed.push([profile, entry]);
    return entry;
  };
  return { feed, send: (args) => runNoyauCall({ pluginId: "demo", pluginName: "Demo", views: ["main"], profileId, granted, notify }, { name: "notify", args }) };
}

test("ctx.noyau.notify: opens a view of the plugin itself, on one item, at an address Noyau builds", async () => {
  const { feed, send } = bench();
  assert.deepEqual(await send({ title: "Post not published", body: "Open it.", view: "main", item: "atlas/42&view=admin" }), { sent: true });
  assert.deepEqual(feed, [["lea", { kind: "plugin", title: "Post not published", body: "Open it.", url: "/?view=plugin%3Ademo%2Fmain&item=atlas%2F42%26view%3Dadmin" }]]);
  const { searchParams } = new URL(feed[0][1].url, "https://noyau.example");
  assert.deepEqual([searchParams.getAll("view"), runTarget(searchParams)], [["plugin:demo/main"], { item: "atlas/42&view=admin" }]);
  await assert.rejects(send({ title: "x", view: "other" }), /Unknown view/);
  await assert.rejects(send({ title: "x", view: "../admin" }), /Unknown view/);
  assert.equal((await send({ title: "x", url: "https://evil.example/" })).sent, true);
  assert.equal(feed[1][1].url, undefined);
});

test("ctx.noyau.notify: the same tag enters once, and nobody is notified without an account or the permission", async () => {
  const { feed, send } = bench();
  assert.equal((await send({ title: "x", tag: "post-42" })).sent, true);
  assert.equal((await send({ title: "x", tag: "post-42" })).sent, false);
  assert.deepEqual(feed.map(([, { tag }]) => tag), ["plugin:demo:post-42"]);
  const background = bench({ profileId: null });
  assert.deepEqual([await background.send({ title: "x" }), background.feed], [{ sent: false }, []]);
  await assert.rejects(bench({ granted: [] }).send({ title: "x" }), { code: "permission-denied" });
});
