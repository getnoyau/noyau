// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ContextAudit, auditProposals, parseUsage, projectSlug } from "./context-audit.js";

const usageOf = (lines) => parseUsage(lines.join("\n"));

test("tool and skill calls are read from the transcript", () => {
  const usage = usageOf([
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"terse:terse"}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__plugin_stripe_stripe__list","input":{}}]}}',
    '{"type":"user","message":{"content":"pas un appel"}}',
  ]);
  assert.equal(usage.tools.Bash, 1);
  assert.equal(usage.skills["terse:terse"], 1);
  assert.equal(usage.tools.mcp__plugin_stripe_stripe__list, 1);
});

test("only what was never used is offered for removal", () => {
  const usage = usageOf([
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"terse:terse"}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__plugin_stripe_stripe__charges","input":{}}]}}',
  ]);
  const proposals = auditProposals({
    plugins: [
      { name: "terse@terse", shortName: "terse", skills: [{ name: "terse", weight: 400 }], servers: [] },
      { name: "stripe@official", shortName: "stripe", skills: [{ name: "stripe-docs", weight: 400 }], servers: ["stripe"] },
      { name: "frontend@official", shortName: "frontend", skills: [{ name: "frontend-design", weight: 800 }], servers: [] },
    ],
    skills: [
      { name: "noyau-agents", plugin: null, weight: 600 },
      { name: "orbit-knowledge", plugin: null, weight: 400, hidden: true },
    ],
    servers: [{ name: "gmail" }],
    usage,
  });

  const ids = proposals.map((item) => item.id);
  // Used plugin and MCP server: untouchable. Skill already hidden: nothing to offer.
  assert.ok(!ids.includes("plugin:terse@terse"));
  assert.ok(!ids.includes("plugin:stripe@official"));
  assert.ok(!ids.includes("skill:orbit-knowledge"));
  assert.deepEqual(ids.sort(), ["mcp:gmail", "plugin:frontend@official", "skill:noyau-agents"]);
  assert.equal(proposals.find((item) => item.id === "mcp:gmail").risk, "medium");
});

test("the working folder gives the transcripts directory name", () => {
  assert.equal(projectSlug("/home/user/projects/noyau"), "-home-user-projects-noyau");
});

test("apply then undo leaves the settings file as before", async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-audit-"));
  const audit = new ContextAudit({ homeDir: cwd });
  const file = path.join(cwd, ".claude", "settings.local.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ permissions: { allow: ["Bash(ls:*)"] } }, null, 2), "utf8");

  const catalog = [
    { id: "plugin:stripe@official", kind: "plugin", target: "stripe@official", label: "stripe", savedTokens: 900 },
    { id: "skill:noyau-agents", kind: "skill", target: "noyau-agents", label: "noyau-agents", savedTokens: 150 },
    { id: "mcp:gmail", kind: "mcp", target: "gmail", label: "gmail", savedTokens: 400 },
  ];

  const applied = await audit.apply(cwd, ["plugin:stripe@official", "skill:noyau-agents", "mcp:gmail"], catalog);
  assert.equal(applied.savedTokens, 1450);
  const written = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(written.enabledPlugins["stripe@official"], false);
  assert.equal(written.skillOverrides["noyau-agents"].visibility, "hidden");
  assert.deepEqual(written.disabledMcpjsonServers, ["gmail"]);
  // Neighbouring settings do not change.
  assert.deepEqual(written.permissions.allow, ["Bash(ls:*)"]);

  await audit.revert(cwd);
  const restored = JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual(restored, { permissions: { allow: ["Bash(ls:*)"] } });
  await assert.rejects(() => audit.revert(cwd), /No optimization to cancel/);
  await fs.rm(cwd, { recursive: true, force: true });
});

test("the local model can protect an item without deciding anything else", async () => {
  const audit = new ContextAudit({
    homeDir: "/tmp/noyau-home",
    localLlm: { chat: async () => '{"keep":["mcp:gmail"],"reasons":{"mcp:gmail":"Sert aux rappels."}}' },
  });
  const reviewed = await audit.review([
    { id: "mcp:gmail", label: "gmail", detail: "", savedTokens: 400, reason: "Jamais appelé." },
    { id: "skill:vieux", label: "vieux", detail: "", savedTokens: 100, reason: "Jamais appelé." },
  ]);
  assert.equal(reviewed[0].advised, false);
  assert.equal(reviewed[0].reason, "Sert aux rappels.");
  assert.equal(reviewed[1].advised, true);
});

test("lightening an agent only writes to its own file", async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-audit-"));
  const audit = new ContextAudit({ homeDir: cwd });
  const projectFile = path.join(cwd, ".claude", "settings.local.json");
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await fs.writeFile(projectFile, JSON.stringify({ enabledPlugins: { "stripe@official": true } }, null, 2), "utf8");
  const agentFile = path.join(cwd, "agent-settings", "noyau-claude-1.json");

  const catalog = [{ id: "plugin:stripe@official", kind: "plugin", target: "stripe@official", label: "stripe", savedTokens: 900 }];
  await audit.apply(cwd, ["plugin:stripe@official"], catalog, agentFile);

  assert.equal(JSON.parse(await fs.readFile(agentFile, "utf8")).enabledPlugins["stripe@official"], false);
  // The folder stays intact: another agent of the same project keeps its tools.
  assert.equal(JSON.parse(await fs.readFile(projectFile, "utf8")).enabledPlugins["stripe@official"], true);

  await audit.revert(cwd, agentFile);
  await assert.rejects(() => fs.readFile(agentFile, "utf8"), /ENOENT/);
  await fs.rm(cwd, { recursive: true, force: true });
});
