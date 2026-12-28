// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AccountLeases } from "./account-leases.js";
import { SendNotices } from "./send-notices.js";
import { commentActionRoutes } from "../routes/comment-actions.js";

const until = async (check) => { for (let tries = 0; tries < 200; tries += 1) { if (check()) return; await new Promise((resolve) => { setTimeout(resolve, 10); }); } throw new Error("never came"); };
async function setup(t, { windowMs = 200 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-send-notices-"));
  const leases = new AccountLeases({ file: path.join(dir, "leases.json") });
  await leases.load();
  t.after(async () => { await leases.store.queue; await fs.rm(dir, { recursive: true, force: true }); });
  const world = { stopped: [], onScreen: false };
  const notices = new SendNotices({ leases, windowMs, describe: () => ({ projectName: "Acme", networkLabel: "X", title: "Slow builds" }), isOnScreen: () => world.onScreen, onStop: (lease) => { world.stopped.push(lease.cardId); leases.touch(lease, { isStopped: true, stoppedBy: "person" }); } });
  const take = (network, cardId, sessionId = cardId, profileId = "me") => leases.take({ profileId, network, projectId: "p1", cardId, sessionId, account: "acme" });
  return { notices, leases, world, take };
}

test("the banner shows the claim, then the action 3 seconds before it, and passes when nobody stops it", async (t) => {
  const { notices, take, world } = await setup(t);
  assert.equal(notices.active("me"), null);
  const lease = take("x", "c1");
  const told = [];
  const leave = notices.subscribe("me", (state) => told.push(state?.pendingStop ? state.step : null));
  const startedAt = Date.now();
  await notices.announce(lease, "publish");
  assert.ok(Date.now() - startedAt >= 190);
  leave();
  assert.deepEqual(told, [null, "publish", null]);
  assert.equal(notices.active("me").projectName, "Acme");
  assert.equal(notices.active("somebody"), null, "another person's Chrome");
  world.onScreen = true;
  assert.deepEqual([notices.active("me").isQuiet, notices.active("me").cardId], [true, "c1"], "the screen has its own banner, and the page is ready for the 3 seconds");
  const press = notices.announce(lease, "publish");
  await until(() => notices.active("me").pendingStop);
  assert.equal(notices.active("me").isQuiet, false, "Stop shows");
  await press;
});

test("Stop during the 3 seconds refuses the action and ends the claim; two comments are announced one after the other", async (t) => {
  const { notices, take, world } = await setup(t);
  const [first, second] = [take("x", "c1"), take("youtube", "c2")];
  const both = [notices.announce(first, "publish"), notices.announce(second, "publish")];
  const settled = Promise.allSettled(both);
  await until(() => notices.active("me")?.pendingStop);
  assert.equal(notices.active("me").cardId, "c1");
  notices.stop("me", "c1");
  await until(() => notices.active("me")?.pendingStop && notices.active("me").cardId === "c2");
  const [one, other] = await settled;
  assert.deepEqual([one.reason?.code, other.status, world.stopped], ["stoppedByPerson", "fulfilled", ["c1"]]);
  assert.throws(() => notices.stop("me", "c9"), { code: "claimOver" });
  assert.throws(() => notices.stop("somebody", "c2"), { code: "claimOver" });
});

test("a claim that is over, or a banner that cannot be told, sends nothing", async (t) => {
  const { notices, leases, take } = await setup(t);
  const lease = take("x", "c1");
  notices.describe = () => { throw new Error("broken"); };
  notices.subscribe = null;
  notices.of("me").listeners.add(() => {});
  await assert.rejects(notices.announce(lease, "publish"), /broken/);
  await leases.release(lease);
  await assert.rejects(notices.announce(lease, "publish"), { code: "claimOver" });
});

test("only the person sees and stops it: never an agent, a plugin or an API key", async (t) => {
  const { notices, take, world } = await setup(t);
  take("x", "c1");
  const app = express();
  app.use((request, _response, next) => { const who = request.get("x-who"); request.profile = { id: who === "other" ? "other" : "me" }; if (who === "agent") request.agentSessionId = "a1"; if (who === "token") request.apiTokenId = "t"; if (who === "plugin") request.pluginApiId = "p"; next(); });
  app.use("/api/comment-actions", commentActionRoutes({ notices, mayComment: () => true }));
  const server = await new Promise((resolve) => { const item = app.listen(0, "127.0.0.1", () => resolve(item)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const call = async (who, method = "GET", route = "") => { const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/comment-actions${route}`, { method, headers: { "x-who": who } }); return { status: reply.status, body: await reply.json() }; };
  for (const who of ["agent", "token", "plugin"]) assert.deepEqual([(await call(who)).status, (await call(who, "POST", "/c1/stop")).status], [403, 403], who);
  assert.equal((await call("other")).body.active, null);
  assert.equal((await call("other", "POST", "/c1/stop")).status, 404);
  assert.deepEqual(world.stopped, []);
  assert.equal((await call("person")).body.active.cardId, "c1");
  assert.equal((await call("person", "POST", "/c1/stop")).status, 200);
  assert.deepEqual(world.stopped, ["c1"]);
});
