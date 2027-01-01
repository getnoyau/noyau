// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { reviewerCommand } from "../task-reviewer-runner.js";
import { createCheckModel } from "./check-model.js";
import { createProxyChecker } from "./comment-check.js";

const noProxy = async () => { throw new Error("connect ECONNREFUSED"); };
const input = { profileId: "owner", post: { network: "youtube", title: "How do you back up a home server?" }, comment: "A second disk in another room already covers most accidents." };

test("the hard rules still refuse before any account is asked", async () => {
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => ["claude"], run: async () => assert.fail("asked") });
  assert.equal((await createProxyChecker({ model })({ ...input, comment: "See everything on https://example.com today, friends." })).code, "promoSpam");
});

test("engines that can run commands never read a stranger's post", async () => {
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => ["codex", "antigravity"], run: async () => assert.fail("asked") });
  assert.equal((await createProxyChecker({ model })(input)).code, "checkUnsure");
});

test("the Claude account that reads a stranger's post gets no tool and no MCP server", () => {
  for (const engine of ["claude", "claude:work"]) {
    const { file, args, stdin } = reviewerCommand({ engine, scratch: "/tmp/check", outputFile: "/tmp/check/reply.txt", claudeConfigFor: () => "/tmp/claude-work" });
    const line = [file, ...args];
    assert.equal(line[line.indexOf("--tools") + 1], "", engine);
    assert.ok(line.includes("--strict-mcp-config"), engine);
    assert.ok(!line.includes("--mcp-config"), "strict with no file given is an empty MCP list");
    assert.equal(line[line.indexOf("--setting-sources") + 1], "project", "the scratch folder is empty: no hook or plugin of the person's");
    assert.equal(stdin, true);
  }
});
