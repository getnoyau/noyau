// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { TurnHooks } from "./turn-hooks.js";

test("agent alerts appear in the in-app feed even if no device receives a push", async () => {
  const feed = [];
  const pushes = [];
  const hooks = new TurnHooks({
    activeDevice: () => "phone",
    notificationIcon: async () => "/icon.svg",
    primaryProfileId: "owner",
    push: { send: async (...args) => { pushes.push(args); return 0; } },
    recordNotification: async (...args) => { feed.push(args); },
    watchingSession: (_profile, session) => session === "open",
  });
  const payload = { title: "Agent ready", body: "Work finished", tag: "same-thread", kind: "done" };
  assert.equal(await hooks.deliver({ ...payload }, "agent", { profileId: "alex" }), 0);
  assert.equal(await hooks.deliver({ ...payload }, "agent", { profileId: "alex" }), 0);
  await hooks.deliver({ ...payload }, "open", { profileId: "alex" });
  assert.equal(feed.length, 2);
  assert.deepEqual(feed[0], ["alex", { kind: "agent", title: payload.title, body: payload.body, url: "/?session=agent&profile=alex", target: { kind: "session", id: "agent", state: "done" } }]);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[0][0].tag, "same-thread");
  assert.deepEqual(pushes[0].slice(1), ["alex", "phone"]);
});
