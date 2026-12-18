// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createProjectPayloadService } from "./project-payload.js";

const service = createProjectPayloadService({
  managerView: () => null,
  primaryProfileId: "owner",
  profileService: { isAdmin: () => true, resolve: (id) => ({ id: id || "owner", name: "Owner" }), get: () => ({}), list: () => [] },
  projectAccessLevel: () => "owner",
  projectImages: { roots: () => [] },
  workspaceRoot: os.tmpdir(),
});

test("a new project asks before agents read secrets; a preset sets the default mode of new agents", async () => {
  const created = await service.projectInput({ name: "New", permissionPreset: "safe" }, { profileId: "owner" });
  assert.equal(created.agentSecrets, "ask");
  assert.equal(created.permissionPreset, "safe");
  assert.equal(created.defaultPermissionMode, "supervised");
  assert.equal(created.finishRules, null);

  const free = await service.projectInput({ permissionPreset: "free", finishRules: { tests: true, commands: ["npm run lint"] } }, created);
  assert.equal(free.defaultPermissionMode, "full");
  assert.deepEqual(free.finishRules, { tests: true, build: false, version: false, commands: ["npm run lint"] });
  assert.equal(free.agentSecrets, "ask", "untouched fields keep their value");
});

test("a migrated project keeps allow until its owner changes it", async () => {
  const migrated = { name: "Old", profileId: "owner", agentSecrets: "allow", defaultPermissionMode: "full" };
  assert.equal((await service.projectInput({ name: "Old" }, migrated)).agentSecrets, "allow");
  assert.equal((await service.projectInput({ agentSecrets: "ask" }, migrated)).agentSecrets, "ask");
  assert.equal((await service.projectInput({ agentSecrets: "bogus" }, migrated)).agentSecrets, "allow");
});

test("the payload shows the effective guardrails, presets included for projects saved before them", () => {
  const payload = service.projectPayload("p1", { name: "Old", profileId: "owner", defaultPermissionMode: "full" }, "owner");
  assert.equal(payload.permissionPreset, "auto");
  assert.equal(payload.agentSecrets, "ask");
  assert.deepEqual(payload.finishRules, { tests: false, build: false, version: false, commands: [] });
});

test("the owner sees when the project's repository has its own Stop hook; others do not", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "guardrail-payload-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { name: "Repo", profileId: "owner", rootPath: root };
  assert.equal(service.projectPayload("p1", project, "owner").ownStopHook, false);
  await fs.mkdir(path.join(root, ".git"));
  await fs.mkdir(path.join(root, ".claude"));
  await fs.writeFile(path.join(root, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "check" }] }] } }));
  assert.equal(service.projectPayload("p1", project, "owner").ownStopHook, true);
  assert.equal(service.projectPayload("p1", project, "member").ownStopHook, undefined);
});

test("auto mode rules are saved, kept by other edits, and shown to the owner only", async () => {
  const created = await service.projectInput({ name: "New", autoMode: { allow: ["restart staging", " "] } });
  const rules = { environment: [], allow: ["restart staging"], softDeny: [], hardDeny: [] };
  assert.deepEqual(created.autoMode, rules);
  const renamed = { ...(await service.projectInput({ name: "Renamed" }, created)), profileId: "owner" };
  assert.deepEqual(renamed.autoMode, rules);
  assert.deepEqual(service.projectPayload("p1", renamed, "owner").autoMode, rules);
  assert.equal(service.projectPayload("p1", renamed, "member").autoMode, undefined);
});
