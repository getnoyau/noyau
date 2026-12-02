// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listSkills, parseFrontmatter, skillToken } from "./skills-catalog.js";

async function skill(root, dir, body) {
  await fs.mkdir(path.join(root, dir), { recursive: true });
  await fs.writeFile(path.join(root, dir, "SKILL.md"), body);
}

test("frontmatter et jeton par moteur", () => {
  assert.deepEqual(parseFrontmatter("---\nname: deploy\ndescription: \"Met en ligne\"\n---\n# x"), { name: "deploy", description: "Met en ligne" });
  assert.equal(skillToken("claude", "deploy"), "/deploy");
  assert.equal(skillToken("codex", "deploy"), "$deploy");
  assert.match(skillToken("antigravity", "deploy"), /deploy/);
});

test("compétences globales et du projet, sans doublon", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "skills-home-"));
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "skills-cwd-"));
  try {
    await skill(path.join(home, ".codex", "skills"), "alpha", "---\nname: alpha\ndescription: Globale\n---\n");
    await skill(path.join(cwd, ".agents", "skills"), "beta", "---\ndescription: Du projet\n---\n");
    await skill(path.join(cwd, ".agents", "skills"), "alpha2", "---\nname: alpha\n---\n");
    await fs.mkdir(path.join(cwd, ".agents", "skills", "vide"), { recursive: true });
    const skills = await listSkills({ assistant: "codex", cwd, home });
    assert.deepEqual(skills.map((item) => [item.name, item.token, item.scope]), [["alpha", "$alpha", "user"], ["beta", "$beta", "project"]]);
    assert.equal(skills[1].description, "Du projet");
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(cwd, { recursive: true, force: true });
  }
});
