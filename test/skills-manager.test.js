// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillsManager, setFrontmatter, skillTemplate, splitFrontmatter, validName, validRelative } from "../apps/server/skills-manager.js";
import { parseFrontmatter } from "../apps/server/skills-catalog.js";

async function setup() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "skills-manager-"));
  const home = path.join(base, "home");
  const dataDir = path.join(base, "data");
  const account = path.join(base, "accounts", "claude-a");
  const project = path.join(base, "projet");
  await fs.mkdir(path.join(home, ".claude"), { recursive: true });
  await fs.mkdir(path.join(home, ".codex"), { recursive: true });
  await fs.mkdir(account, { recursive: true });
  await fs.mkdir(project, { recursive: true });
  let clock = 1_700_000_000_000;
  const manager = new SkillsManager({
    dataDir, home,
    accounts: () => [{ id: "claude-a", name: "Perso", dir: account }],
    projects: () => [{ id: "p1", name: "Projet", root: project }],
    now: () => (clock += 1000),
  });
  return { base, home, dataDir, account, project, manager, cleanup: () => fs.rm(base, { recursive: true, force: true }) };
}

const scopeOf = (list, id) => list.scopes.find((scope) => scope.id === id);

test("names and paths validated", () => {
  assert.equal(validName("deploy-prod_1.2"), "deploy-prod_1.2");
  for (const bad of ["", "..", "a..b", "../x", "a/b", ".cache", "-x", "x".repeat(65), "é"]) assert.throws(() => validName(bad), /Invalid name/);
  assert.equal(validRelative("scripts/run.sh"), "scripts/run.sh");
  for (const bad of ["../x", "a/../../x", "/etc/passwd", "a/./b", "", "a\u0000b"]) assert.throws(() => validRelative(bad), /Invalid file path/);
});

test("frontmatter: fields replaced without losing others, multiline values read", () => {
  const text = "---\nname: x\ndescription: >\n  ancienne\n  description\nallowed-tools: Bash\n---\n\n# Corps\n";
  assert.equal(parseFrontmatter(text).description, "ancienne description");
  const next = setFrontmatter(text, { description: "Met en ligne: prod" });
  assert.deepEqual(parseFrontmatter(next), { name: "x", description: "Met en ligne: prod", "allowed-tools": "Bash" });
  assert.equal(splitFrontmatter(next).body, "\n# Corps\n");
  assert.match(setFrontmatter("# sans entête", { name: "y" }), /^---\nname: y\n---\n\n# sans entête/);
});

test("create, read, write an attached file, category", async () => {
  const { manager, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "deploy", description: "Déploie l'app", category: "Ops" });
    await manager.writeFile("global", 0, "deploy", "scripts/run.sh", { content: "echo ok\n" });
    const skill = await manager.read("global", 0, "deploy");
    assert.match(skill.content, /description: Déploie l'app/);
    assert.deepEqual(skill.files.map((file) => file.path), ["scripts", "scripts/run.sh"]);
    assert.equal(skill.category, "Ops");
    assert.equal((await manager.readFile("global", 0, "deploy", "scripts/run.sh")).content, "echo ok\n");
    const list = await manager.list();
    assert.equal(scopeOf(list, "global").skills[0].description, "Déploie l'app");
    assert.deepEqual(list.folders, ["Ops"]);
    await assert.rejects(manager.create("global", 0, { name: "deploy" }), /already exists here/);
    await assert.rejects(manager.deleteFile("global", 0, "deploy", "SKILL.md"), /SKILL\.md is required/);
  } finally { await cleanup(); }
});

test("no access outside the skill, even through a symlink", async () => {
  const { manager, base, dataDir, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "s" });
    const dir = path.join(dataDir, "skills", "s");
    await fs.writeFile(path.join(base, "secret.txt"), "secret");
    await fs.symlink(path.join(base, "secret.txt"), path.join(dir, "lien.txt"));
    await fs.symlink(base, path.join(dir, "evasion"));
    await assert.rejects(manager.readFile("global", 0, "s", "lien.txt"), /Symbolic link: access denied/);
    await assert.rejects(manager.readFile("global", 0, "s", "evasion/secret.txt"), /Path outside the skill/);
    await assert.rejects(manager.writeFile("global", 0, "s", "evasion/x.txt", { content: "x" }), /Path outside the skill/);
    await assert.rejects(manager.readFile("global", 0, "s", "../../secret.txt"), /Invalid file path/);
    await assert.rejects(manager.read("global", 0, "../data"), /Invalid name/);
    await assert.rejects(manager.read("project:inconnu", 0, "s"), /Scope not found/);
    await assert.rejects(manager.read("global", 3, "s"), /Folder not found/);
    // A skill from an engine root that points elsewhere is refused.
    await fs.mkdir(path.join(base, "home", ".claude", "skills"), { recursive: true });
    await fs.mkdir(path.join(base, "ailleurs"));
    await fs.writeFile(path.join(base, "ailleurs", "SKILL.md"), "---\nname: ailleurs\n---\n");
    await fs.symlink(path.join(base, "ailleurs"), path.join(base, "home", ".claude", "skills", "ailleurs"));
    await assert.rejects(manager.read("engine:claude", 0, "ailleurs"), /outside the allowed folders/);
  } finally { await cleanup(); }
});

test("sync: installed, missing, conflict, unavailable, switches", async () => {
  const { manager, home, account, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "deploy" });
    await fs.mkdir(path.join(home, ".agents", "skills", "deploy"), { recursive: true });
    let skill = scopeOf(await manager.list(), "global").skills[0];
    assert.deepEqual(skill.targets, { "engine:claude": "absent", "engine:codex": "conflict", "engine:antigravity": "unavailable", "account:claude-a": "absent" });
    const result = await manager.setTarget("deploy", "all", true);
    assert.deepEqual(result.targets, { "engine:claude": "installed", "engine:codex": "conflict", "engine:antigravity": "unavailable", "account:claude-a": "installed" });
    assert.ok((await fs.lstat(path.join(account, "skills", "deploy"))).isSymbolicLink());
    // Seen from the engine scope: read-only global link.
    const linked = scopeOf(await manager.list(), "engine:claude").skills[0];
    assert.equal(linked.linked, "global");
    await assert.rejects(manager.writeFile("engine:claude", 0, "deploy", "x.md", { content: "x" }), /edit it from Global/);
    assert.equal((await manager.read("engine:claude", 0, "deploy")).linked, "global");
    await manager.setTarget("deploy", "account:claude-a", false);
    skill = scopeOf(await manager.list(), "global").skills[0];
    assert.equal(skill.targets["account:claude-a"], "absent");
    // The conflict is never overwritten.
    await manager.setTarget("deploy", "engine:codex", true);
    assert.ok((await fs.lstat(path.join(home, ".agents", "skills", "deploy"))).isDirectory());
    await assert.rejects(manager.setTarget("deploy", "engine:inconnu", true), /Target not found/);
  } finally { await cleanup(); }
});

test("renaming a global skill moves its links; deleting trashes it and restoring puts them back", async () => {
  const { manager, home, dataDir, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "alpha", category: "Ops" });
    await manager.setTarget("alpha", "engine:claude", true);
    await manager.rename("global", 0, "alpha", "beta");
    const link = path.join(home, ".claude", "skills", "beta");
    assert.equal(await fs.realpath(link), await fs.realpath(path.join(dataDir, "skills", "beta")));
    await assert.rejects(fs.lstat(path.join(home, ".claude", "skills", "alpha")));
    assert.match(await fs.readFile(path.join(dataDir, "skills", "beta", "SKILL.md"), "utf8"), /name: beta/);
    assert.equal((await manager.read("global", 0, "beta")).category, "Ops");

    const { trashed } = await manager.remove("global", 0, "beta");
    await assert.rejects(fs.lstat(link));
    assert.equal(scopeOf(await manager.list(), "global").skills.length, 0);
    const trash = await manager.trash();
    assert.deepEqual(trash.map((item) => [item.name, item.scope, item.targets]), [["beta", "global", ["engine:claude"]]]);
    await manager.restore(trashed);
    assert.equal((await manager.read("global", 0, "beta")).category, "Ops");
    assert.ok((await fs.lstat(link)).isSymbolicLink());
    assert.deepEqual(await manager.trash(), []);
    await assert.rejects(manager.restore("../../etc"), /Item not found/);
  } finally { await cleanup(); }
});

test("removing a global link from an engine does not delete the source", async () => {
  const { manager, home, dataDir, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "g" });
    await manager.setTarget("g", "engine:claude", true);
    assert.deepEqual(await manager.remove("engine:claude", 0, "g"), { unlinked: true });
    await assert.rejects(fs.lstat(path.join(home, ".claude", "skills", "g")));
    assert.ok(await fs.stat(path.join(dataDir, "skills", "g", "SKILL.md")));
  } finally { await cleanup(); }
});

test("duplicate, move to a project, empty the trash", async () => {
  const { manager, project, cleanup } = await setup();
  try {
    await manager.create("account:claude-a", 0, { name: "notes" });
    await manager.writeFile("account:claude-a", 0, "notes", "ref.md", { content: "ref" });
    assert.deepEqual(await manager.duplicate("account:claude-a", 0, "notes"), { scope: "account:claude-a", root: 0, name: "notes-copie" });
    assert.equal((await manager.duplicate("account:claude-a", 0, "notes")).name, "notes-copie-2");
    assert.match(await fs.readFile(path.join((await manager.read("account:claude-a", 0, "notes-copie")).path, "SKILL.md"), "utf8"), /name: notes-copie/);
    await manager.move("account:claude-a", 0, "notes", { toScope: "project:p1", toRoot: 1 });
    assert.equal(await fs.readFile(path.join(project, ".agents", "skills", "notes", "ref.md"), "utf8"), "ref");
    await assert.rejects(manager.read("account:claude-a", 0, "notes"), /Skill not found/);
    await assert.rejects(manager.move("project:p1", 1, "notes", { toScope: "account:claude-a", newName: "notes-copie" }), /already exists at the destination/);
    await manager.remove("project:p1", 1, "notes");
    await manager.remove("account:claude-a", 0, "notes-copie");
    assert.equal((await manager.trash()).length, 2);
    await manager.purge("all");
    assert.deepEqual(await manager.trash(), []);
  } finally { await cleanup(); }
});

test("folders (categories): add, rename, remove", async () => {
  const { manager, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "a", category: "Ops" });
    await manager.folders("add", "Docs");
    await manager.folders("rename", "Ops", "Prod");
    assert.equal((await manager.read("global", 0, "a")).category, "Prod");
    assert.deepEqual((await manager.folders("remove", "Prod")).folders, ["Docs"]);
    assert.equal((await manager.read("global", 0, "a")).category, "");
    await assert.rejects(manager.folders("add", "a/b"), /Invalid folder name/);
  } finally { await cleanup(); }
});

test("zip import: one or several skills, dangerous paths refused", async () => {
  const { manager, base, dataDir, cleanup } = await setup();
  try {
    const src = path.join(base, "src");
    await fs.mkdir(path.join(src, "pack", "un", "docs"), { recursive: true });
    await fs.mkdir(path.join(src, "pack", "deux"), { recursive: true });
    await fs.writeFile(path.join(src, "pack", "un", "SKILL.md"), "---\nname: un\n---\n");
    await fs.writeFile(path.join(src, "pack", "un", "docs", "a.md"), "a");
    await fs.writeFile(path.join(src, "pack", "deux", "SKILL.md"), "---\nname: deux\n---\n");
    execFileSync("zip", ["-qr", path.join(base, "pack.zip"), "pack"], { cwd: src });
    const result = await manager.importZip("global", 0, await fs.readFile(path.join(base, "pack.zip")), { category: "Import" });
    assert.deepEqual(result.names.sort(), ["deux", "un"]);
    assert.equal(await fs.readFile(path.join(dataDir, "skills", "un", "docs", "a.md"), "utf8"), "a");
    assert.equal((await manager.read("global", 0, "deux")).category, "Import");
    await assert.rejects(manager.importZip("global", 0, await fs.readFile(path.join(base, "pack.zip"))), /already exists here/);

    // A single skill at the zip root: the name comes from the file.
    await fs.mkdir(path.join(src, "solo"));
    await fs.writeFile(path.join(src, "solo", "SKILL.md"), "---\nname: solo\n---\n");
    execFileSync("zip", ["-q", path.join(base, "solo.zip"), "SKILL.md"], { cwd: path.join(src, "solo") });
    assert.deepEqual((await manager.importZip("engine:claude", 0, await fs.readFile(path.join(base, "solo.zip")), { name: "solo.zip" })).names, ["solo"]);

    // "../" entry: refused before any extraction.
    await fs.mkdir(path.join(src, "evil", "inner"), { recursive: true });
    await fs.writeFile(path.join(src, "evil", "x.md"), "x");
    execFileSync("zip", ["-q", path.join(base, "evil.zip"), "../x.md"], { cwd: path.join(src, "evil", "inner") });
    await assert.rejects(manager.importZip("global", 0, await fs.readFile(path.join(base, "evil.zip"))), /Invalid file path/);
    await assert.rejects(manager.importZip("global", 0, Buffer.from("pas un zip")), /Unreadable zip archive/);
    // Symlinks removed on extraction.
    await fs.mkdir(path.join(src, "lien"));
    await fs.writeFile(path.join(src, "lien", "SKILL.md"), "---\nname: lien\n---\n");
    await fs.symlink("/etc/hostname", path.join(src, "lien", "host"));
    execFileSync("zip", ["-qry", path.join(base, "lien.zip"), "lien"], { cwd: src });
    await manager.importZip("global", 0, await fs.readFile(path.join(base, "lien.zip")));
    await assert.rejects(fs.lstat(path.join(dataDir, "skills", "lien", "host")));
    await assert.rejects(fs.lstat(path.join(dataDir, "tmp", "skill-import-x")));
  } finally { await cleanup(); }
});

test("import of a browser folder", async () => {
  const { manager, dataDir, cleanup } = await setup();
  try {
    const b64 = (text) => Buffer.from(text).toString("base64");
    const result = await manager.importFiles("global", 0, [
      { path: "mon-skill/SKILL.md", base64: b64("---\nname: mon-skill\n---\n") },
      { path: "mon-skill/assets/x.txt", base64: b64("x") },
    ]);
    assert.deepEqual(result.names, ["mon-skill"]);
    assert.equal(await fs.readFile(path.join(dataDir, "skills", "mon-skill", "assets", "x.txt"), "utf8"), "x");
    await assert.rejects(manager.importFiles("global", 0, [{ path: "../evil/SKILL.md", base64: "" }]), /Invalid file path/);
    await assert.rejects(manager.importFiles("global", 0, [{ path: "vide/readme.md", base64: b64("x") }]), /No SKILL\.md found in the import/);
  } finally { await cleanup(); }
});

test("symlinked engine root: write refused", async () => {
  const { manager, base, home, cleanup } = await setup();
  try {
    await fs.mkdir(path.join(base, "ailleurs"));
    await fs.symlink(path.join(base, "ailleurs"), path.join(home, ".claude", "skills"));
    await assert.rejects(manager.create("engine:claude", 0, { name: "x" }), /symbolic link: write denied/);
  } finally { await cleanup(); }
});

test("SKILL.md template: single frontmatter, empty frontmatter accepted", () => {
  const text = skillTemplate({ name: "relecture", description: "Relit une PR." });
  assert.equal(text.match(/^---$/gm).length, 2);
  assert.equal(parseFrontmatter(text).description, "Relit une PR.");
  assert.equal(setFrontmatter("---\n---\nCorps", { name: "x" }), "---\nname: x\n---\n\nCorps");
});
