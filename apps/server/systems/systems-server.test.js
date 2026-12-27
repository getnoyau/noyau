// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { agentToken } from "../agent-tokens.js";
import { ATLAS, hasTmux, startServer } from "../test-support/real-server.js";

test("a system saved on one server loads on another, for the administrator only", { timeout: 180_000, skip: !hasTmux && "tmux is missing" }, async (t) => {
  const source = await startServer(t);
  const target = await startServer(t);
  const content = "---\nname: release-check\ndescription: Checks a release\n---\n\nRun the script.\n";
  await fs.mkdir(path.join(source.data, "skills", "release-check"), { recursive: true });
  await fs.writeFile(path.join(source.data, "skills", "release-check", "SKILL.md"), content);
  // Larger than the 32 kB that other routes accept.
  await fs.writeFile(path.join(source.data, "skills", "release-check", "notes.txt"), "line of notes\n".repeat(8000));
  const made = await source.alex("POST", "/api/automations", { json: { name: "Morning report", prompt: "Summarise what changed.", trigger: { type: "cron", cron: "0 8 * * 1-5" }, destination: { mode: "new", project: ATLAS, assistant: "claude" } } });
  assert.equal(made.status, 201, JSON.stringify(made.data));

  const items = (await source.alex("GET", "/api/admin/systems/items")).data;
  const ids = [...items.skills, ...items.automations].map((item) => item.id);
  const exported = await source.alex("POST", "/api/admin/systems/export", { json: { ids } });
  assert.equal(exported.status, 200, JSON.stringify(exported.data));
  const { raw } = exported.data;
  assert.ok(raw.length > 32 * 1024);

  const preview = await target.alex("POST", "/api/admin/systems/preview", { json: { raw, projectId: ATLAS } });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const chosen = preview.data.items.map((item) => item.id);
  const applied = await target.alex("POST", "/api/admin/systems/apply", { json: { raw, ids: chosen, projectId: ATLAS, mapping: {} } });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  // Whether Claude is installed on the machine running the test decides the automation; the skill never depends on it.
  assert.ok(applied.data.created.some((item) => item.kind === "skills"), JSON.stringify(applied.data));
  assert.equal(await fs.readFile(path.join(target.data, "skills", "release-check", "SKILL.md"), "utf8"), content);

  for (const caller of [source.sam, source.anyone(agentToken(source.master, "alex-agent"))]) {
    for (const [method, url] of [["GET", "/api/admin/systems/items"], ["POST", "/api/admin/systems/export"], ["POST", "/api/admin/systems/preview"]]) {
      const res = await caller(method, url, method === "GET" ? {} : { json: url.endsWith("preview") ? { raw } : { ids } });
      assert.equal(res.status, 403, `${caller === source.sam ? "member" : "agent"} ${method} ${url} ${JSON.stringify(res.data)}`);
    }
  }
});
