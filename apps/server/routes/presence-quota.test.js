// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { presenceRoutes } from "./presence.js";

test("only a visible screen in use counts as looking at the quotas", async () => {
  const looked = [];
  const router = presenceRoutes({ presence: { update() {} }, powerService: { touchClient() {} }, loopbackRequest: () => true, validSessionId: () => true, onLooked: (profileId) => looked.push(profileId) });
  const handler = router.stack.find((layer) => layer.route?.path === "/api/presence").route.stack.at(-1).handle;
  const ping = async (body, profile) => handler({ body, profile: { id: profile } }, { status: () => ({ end() {} }) }, assert.fail);
  await ping({ visible: true, idleMs: 1000 }, "in-use");
  await ping({ visible: true }, "old-client");
  await ping({ visible: false, idleMs: 0 }, "hidden");
  await ping({ visible: true, idleMs: 5 * 60_000 }, "left-alone");
  assert.deepEqual(looked, ["in-use", "old-client"]);
});
