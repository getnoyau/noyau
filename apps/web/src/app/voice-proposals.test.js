// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { proposalFor, registerProposal } from "./voice-proposals/index.js";

test("a proposal kind is looked up by name, unknown kinds have no runner, and a feature can register its own", async () => {
  assert.equal(proposalFor("unknown-kind"), null);
  const ran = [];
  registerProposal({ kind: "delegate-agent", title: () => "Start an agent?", rows: (values) => [["Goal", values.goal]], run: async (values) => { ran.push(values.goal); return "started"; } });
  const kind = proposalFor("delegate-agent");
  assert.deepEqual(kind.rows({ goal: "forecast" }), [["Goal", "forecast"]]);
  assert.equal(await kind.run({ goal: "forecast" }), "started");
  assert.deepEqual(ran, ["forecast"]);
});

test("the kinds folder holds only kinds: its glob leaves out tests and the index, so no test code reaches the bundle", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("./voice-proposals/index.js", import.meta.url), "utf8");
  assert.match(source, /import\.meta\.glob\(\[[^\]]*"!\.\/\*\.test\.js"[^\]]*"!\.\/index\.js"/);
  const { readdir } = await import("node:fs/promises");
  const files = await readdir(new URL("./voice-proposals/", import.meta.url));
  assert.deepEqual(files.filter((file) => file.endsWith(".test.js")), []);
});
