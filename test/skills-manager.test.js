// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillsManager, setFrontmatter, skillTemplate, splitFrontmatter, validName, validRelative } from "../server/skills-manager.js";
import { parseFrontmatter } from "../server/skills-catalog.js";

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

test("noms et chemins validés", () => {
  assert.equal(validName("deploy-prod_1.2"), "deploy-prod_1.2");
  for (const bad of ["", "..", "a..b", "../x", "a/b", ".cache", "-x", "x".repeat(65), "é"]) assert.throws(() => validName(bad), /Nom invalide/);
  assert.equal(validRelative("scripts/run.sh"), "scripts/run.sh");
  for (const bad of ["../x", "a/../../x", "/etc/passwd", "a/./b", "", "a\u0000b"]) assert.throws(() => validRelative(bad), /Chemin/);
});

test("frontmatter : champs remplacés sans perdre les autres, valeurs multilignes lues", () => {
  const text = "---\nname: x\ndescription: >\n  ancienne\n  description\nallowed-tools: Bash\n---\n\n# Corps\n";
  assert.equal(parseFrontmatter(text).description, "ancienne description");
  const next = setFrontmatter(text, { description: "Met en ligne: prod" });
  assert.deepEqual(parseFrontmatter(next), { name: "x", description: "Met en ligne: prod", "allowed-tools": "Bash" });
  assert.equal(splitFrontmatter(next).body, "\n# Corps\n");
  assert.match(setFrontmatter("# sans entête", { name: "y" }), /^---\nname: y\n---\n\n# sans entête/);
});

test("créer, lire, écrire un fichier joint, catégorie", async () => {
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
    await assert.rejects(manager.create("global", 0, { name: "deploy" }), /déjà/);
    await assert.rejects(manager.deleteFile("global", 0, "deploy", "SKILL.md"), /obligatoire/);
  } finally { await cleanup(); }
});

test("aucun accès hors du skill, même par lien symbolique", async () => {
  const { manager, base, dataDir, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "s" });
    const dir = path.join(dataDir, "skills", "s");
    await fs.writeFile(path.join(base, "secret.txt"), "secret");
    await fs.symlink(path.join(base, "secret.txt"), path.join(dir, "lien.txt"));
    await fs.symlink(base, path.join(dir, "evasion"));
    await assert.rejects(manager.readFile("global", 0, "s", "lien.txt"), /Lien symbolique/);
    await assert.rejects(manager.readFile("global", 0, "s", "evasion/secret.txt"), /hors du skill/);
    await assert.rejects(manager.writeFile("global", 0, "s", "evasion/x.txt", { content: "x" }), /hors du skill/);
    await assert.rejects(manager.readFile("global", 0, "s", "../../secret.txt"), /Chemin/);
    await assert.rejects(manager.read("global", 0, "../data"), /Nom invalide/);
    await assert.rejects(manager.read("project:inconnu", 0, "s"), /Portée/);
    await assert.rejects(manager.read("global", 3, "s"), /Dossier introuvable/);
    // Un skill d'une racine de moteur qui pointe ailleurs est refusé.
    await fs.mkdir(path.join(base, "home", ".claude", "skills"), { recursive: true });
    await fs.mkdir(path.join(base, "ailleurs"));
    await fs.writeFile(path.join(base, "ailleurs", "SKILL.md"), "---\nname: ailleurs\n---\n");
    await fs.symlink(path.join(base, "ailleurs"), path.join(base, "home", ".claude", "skills", "ailleurs"));
    await assert.rejects(manager.read("engine:claude", 0, "ailleurs"), /hors des dossiers autorisés/);
  } finally { await cleanup(); }
});

test("synchronisation : installé, absent, conflit, indisponible, interrupteurs", async () => {
  const { manager, home, account, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "deploy" });
    await fs.mkdir(path.join(home, ".agents", "skills", "deploy"), { recursive: true });
    let skill = scopeOf(await manager.list(), "global").skills[0];
    assert.deepEqual(skill.targets, { "engine:claude": "absent", "engine:codex": "conflict", "engine:antigravity": "unavailable", "account:claude-a": "absent" });
    const result = await manager.setTarget("deploy", "all", true);
    assert.deepEqual(result.targets, { "engine:claude": "installed", "engine:codex": "conflict", "engine:antigravity": "unavailable", "account:claude-a": "installed" });
    assert.ok((await fs.lstat(path.join(account, "skills", "deploy"))).isSymbolicLink());
    // Vu depuis la portée du moteur : lien global en lecture seule.
    const linked = scopeOf(await manager.list(), "engine:claude").skills[0];
    assert.equal(linked.linked, "global");
    await assert.rejects(manager.writeFile("engine:claude", 0, "deploy", "x.md", { content: "x" }), /Globaux/);
    assert.equal((await manager.read("engine:claude", 0, "deploy")).linked, "global");
    await manager.setTarget("deploy", "account:claude-a", false);
    skill = scopeOf(await manager.list(), "global").skills[0];
    assert.equal(skill.targets["account:claude-a"], "absent");
    // Le conflit n'est jamais écrasé.
    await manager.setTarget("deploy", "engine:codex", true);
    assert.ok((await fs.lstat(path.join(home, ".agents", "skills", "deploy"))).isDirectory());
    await assert.rejects(manager.setTarget("deploy", "engine:inconnu", true), /Cible/);
  } finally { await cleanup(); }
});

test("renommer un skill global déplace ses liens ; supprimer met à la corbeille et restaurer les remet", async () => {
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
    await assert.rejects(manager.restore("../../etc"), /introuvable/);
  } finally { await cleanup(); }
});

test("retirer un lien global depuis un moteur ne supprime pas la source", async () => {
  const { manager, home, dataDir, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "g" });
    await manager.setTarget("g", "engine:claude", true);
    assert.deepEqual(await manager.remove("engine:claude", 0, "g"), { unlinked: true });
    await assert.rejects(fs.lstat(path.join(home, ".claude", "skills", "g")));
    assert.ok(await fs.stat(path.join(dataDir, "skills", "g", "SKILL.md")));
  } finally { await cleanup(); }
});

test("dupliquer, déplacer vers un projet, vider la corbeille", async () => {
  const { manager, project, cleanup } = await setup();
  try {
    await manager.create("account:claude-a", 0, { name: "notes" });
    await manager.writeFile("account:claude-a", 0, "notes", "ref.md", { content: "ref" });
    assert.deepEqual(await manager.duplicate("account:claude-a", 0, "notes"), { scope: "account:claude-a", root: 0, name: "notes-copie" });
    assert.equal((await manager.duplicate("account:claude-a", 0, "notes")).name, "notes-copie-2");
    assert.match(await fs.readFile(path.join((await manager.read("account:claude-a", 0, "notes-copie")).path, "SKILL.md"), "utf8"), /name: notes-copie/);
    await manager.move("account:claude-a", 0, "notes", { toScope: "project:p1", toRoot: 1 });
    assert.equal(await fs.readFile(path.join(project, ".agents", "skills", "notes", "ref.md"), "utf8"), "ref");
    await assert.rejects(manager.read("account:claude-a", 0, "notes"), /introuvable/);
    await assert.rejects(manager.move("project:p1", 1, "notes", { toScope: "account:claude-a", newName: "notes-copie" }), /existe déjà|déjà/);
    await manager.remove("project:p1", 1, "notes");
    await manager.remove("account:claude-a", 0, "notes-copie");
    assert.equal((await manager.trash()).length, 2);
    await manager.purge("all");
    assert.deepEqual(await manager.trash(), []);
  } finally { await cleanup(); }
});

test("dossiers (catégories) : ajouter, renommer, retirer", async () => {
  const { manager, cleanup } = await setup();
  try {
    await manager.create("global", 0, { name: "a", category: "Ops" });
    await manager.folders("add", "Docs");
    await manager.folders("rename", "Ops", "Prod");
    assert.equal((await manager.read("global", 0, "a")).category, "Prod");
    assert.deepEqual((await manager.folders("remove", "Prod")).folders, ["Docs"]);
    assert.equal((await manager.read("global", 0, "a")).category, "");
    await assert.rejects(manager.folders("add", "a/b"), /invalide/);
  } finally { await cleanup(); }
});

test("import zip : un ou plusieurs skills, chemins dangereux refusés", async () => {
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
    await assert.rejects(manager.importZip("global", 0, await fs.readFile(path.join(base, "pack.zip"))), /existe déjà/);

    // Un seul skill à la racine du zip : le nom vient du fichier.
    await fs.mkdir(path.join(src, "solo"));
    await fs.writeFile(path.join(src, "solo", "SKILL.md"), "---\nname: solo\n---\n");
    execFileSync("zip", ["-q", path.join(base, "solo.zip"), "SKILL.md"], { cwd: path.join(src, "solo") });
    assert.deepEqual((await manager.importZip("engine:claude", 0, await fs.readFile(path.join(base, "solo.zip")), { name: "solo.zip" })).names, ["solo"]);

    // Entrée « ../ » : refusée avant toute extraction.
    await fs.mkdir(path.join(src, "evil", "inner"), { recursive: true });
    await fs.writeFile(path.join(src, "evil", "x.md"), "x");
    execFileSync("zip", ["-q", path.join(base, "evil.zip"), "../x.md"], { cwd: path.join(src, "evil", "inner") });
    await assert.rejects(manager.importZip("global", 0, await fs.readFile(path.join(base, "evil.zip"))), /Chemin/);
    await assert.rejects(manager.importZip("global", 0, Buffer.from("pas un zip")), /illisible/);
    // Liens symboliques retirés à l'extraction.
    await fs.mkdir(path.join(src, "lien"));
    await fs.writeFile(path.join(src, "lien", "SKILL.md"), "---\nname: lien\n---\n");
    await fs.symlink("/etc/hostname", path.join(src, "lien", "host"));
    execFileSync("zip", ["-qry", path.join(base, "lien.zip"), "lien"], { cwd: src });
    await manager.importZip("global", 0, await fs.readFile(path.join(base, "lien.zip")));
    await assert.rejects(fs.lstat(path.join(dataDir, "skills", "lien", "host")));
    await assert.rejects(fs.lstat(path.join(dataDir, "tmp", "skill-import-x")));
  } finally { await cleanup(); }
});

test("import d'un dossier du navigateur", async () => {
  const { manager, dataDir, cleanup } = await setup();
  try {
    const b64 = (text) => Buffer.from(text).toString("base64");
    const result = await manager.importFiles("global", 0, [
      { path: "mon-skill/SKILL.md", base64: b64("---\nname: mon-skill\n---\n") },
      { path: "mon-skill/assets/x.txt", base64: b64("x") },
    ]);
    assert.deepEqual(result.names, ["mon-skill"]);
    assert.equal(await fs.readFile(path.join(dataDir, "skills", "mon-skill", "assets", "x.txt"), "utf8"), "x");
    await assert.rejects(manager.importFiles("global", 0, [{ path: "../evil/SKILL.md", base64: "" }]), /Chemin/);
    await assert.rejects(manager.importFiles("global", 0, [{ path: "vide/readme.md", base64: b64("x") }]), /Aucun SKILL.md/);
  } finally { await cleanup(); }
});

test("racine de moteur en lien symbolique : écriture refusée", async () => {
  const { manager, base, home, cleanup } = await setup();
  try {
    await fs.mkdir(path.join(base, "ailleurs"));
    await fs.symlink(path.join(base, "ailleurs"), path.join(home, ".claude", "skills"));
    await assert.rejects(manager.create("engine:claude", 0, { name: "x" }), /lien symbolique/);
  } finally { await cleanup(); }
});

test("modèle de SKILL.md : un seul frontmatter, frontmatter vide accepté", () => {
  const text = skillTemplate({ name: "relecture", description: "Relit une PR." });
  assert.equal(text.match(/^---$/gm).length, 2);
  assert.equal(parseFrontmatter(text).description, "Relit une PR.");
  assert.equal(setFrontmatter("---\n---\nCorps", { name: "x" }), "---\nname: x\n---\n\nCorps");
});
