// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { proposalFor, registerProposal } from "./index.js";

test("a proposal kind is looked up by name, unknown kinds have no runner, and a feature can register its own", async () => {
  assert.equal(proposalFor("unknown-kind"), null);
  const ran = [];
  registerProposal({ kind: "delegate-agent", title: () => "Start an agent?", rows: (values) => [["Goal", values.goal]], run: async (values) => { ran.push(values.goal); return "started"; } });
  const kind = proposalFor("delegate-agent");
  assert.deepEqual(kind.rows({ goal: "forecast" }), [["Goal", "forecast"]]);
  assert.equal(await kind.run({ goal: "forecast" }), "started");
  assert.deepEqual(ran, ["forecast"]);
});
