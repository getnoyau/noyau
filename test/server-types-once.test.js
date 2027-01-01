// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { serverTypesOnce } from "../apps/web/src/server-types-once.js";

test("only a server that reads submitId on both ways may be sent a message twice", async () => {
  const server = (version) => async () => new Response(JSON.stringify({ version }));
  assert.equal(await serverTypesOnce(server("0.387.0")), false);
  assert.equal(await serverTypesOnce(server("0.400.1")), true);
  assert.equal(await serverTypesOnce(async () => { throw new Error("offline"); }), null);
  assert.equal(await serverTypesOnce(async () => new Response("{}", { status: 502 })), null);
});
