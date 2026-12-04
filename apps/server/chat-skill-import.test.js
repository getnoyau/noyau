// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { importChatSkill } from "./chat-skill-import.js";
import { SkillsManager } from "./skills-manager.js";

test("importChatSkill imports an explicitly shared .md skill attachment into the agent scope", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chat-skill-"));
  try {
    const dataDir = path.join(tmp, "data");
    const uploadsDir = path.join(dataDir, "uploads", "profiles", "u1");
    const projectDir = path.join(tmp, "proj");
    await fs.mkdir(uploadsDir, { recursive: true });
    await fs.mkdir(projectDir, { recursive: true });
    const uploadFile = path.join(uploadsDir, "s1-abc-my-skill.md");
    await fs.writeFile(uploadFile, "---\nname: my-skill\ndescription: Test skill\n---\n# Steps\nDo the thing.\n");

    const agentDir = path.join(dataDir, "agent-skills", "s1");
    const manager = new SkillsManager({
      dataDir,
      home: path.join(tmp, "home"),
      agents: () => [{ id: "s1", name: "Agent 1", dir: agentDir }],
      projects: () => [{ id: "p1", name: "Proj", root: projectDir }],
    });
    const saved = new Map([["s1", { id: "s1", assistant: "codex", projectId: "p1" }]]);
    const store = { get: (id) => saved.get(id), set: async (id, v) => saved.set(id, v) };

    const added = await importChatSkill({
      text: `Voici un skill pour toi\n\nFichier joint : ${uploadFile}`,
      session: saved.get("s1"),
      skillsManager: manager,
      uploadsDir: path.join(dataDir, "uploads"),
      store,
    });
    assert.equal(added?.name, "my-skill");
    assert.equal(added?.scope, "agent:s1");
    const skillMd = await fs.readFile(path.join(agentDir, "my-skill", "SKILL.md"), "utf8");
    assert.match(skillMd, /Do the thing\./);
    assert.equal(saved.get("s1").addedSkills.length, 1);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("importChatSkill ignores non-skill attachments", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chat-noskill-"));
  try {
    const dataDir = path.join(tmp, "data");
    const uploadsDir = path.join(dataDir, "uploads");
    await fs.mkdir(uploadsDir, { recursive: true });
    const notesFile = path.join(uploadsDir, "notes.md");
    await fs.writeFile(notesFile, "# Just some notes\nNothing special.\n");
    const manager = new SkillsManager({ dataDir, home: path.join(tmp, "home") });
    const added = await importChatSkill({
      text: `Lis ce fichier\n\nFichier joint : ${notesFile}`,
      session: { id: "s1", assistant: "claude" },
      skillsManager: manager,
      uploadsDir,
    });
    assert.equal(added, null);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
