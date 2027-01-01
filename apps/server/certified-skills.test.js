// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BUNDLED_DIR, CertifiedSkills } from "./certified-skills.js";
import { INDEX_NAMESPACE, contentHash, parseIndex, sha256, verifyIndex } from "./skills-certification.js";
import { SkillsManager } from "./skills-manager.js";

const COMMIT = "a".repeat(40);
const SKILL = "---\nname: demo-skill\ndescription: Demo.\n---\n# Demo\n";
const MIT = "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n";

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function signer(dir) {
  const key = path.join(dir, "key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key]);
  return {
    publicKey: execFileSync("ssh-keygen", ["-y", "-f", key], { encoding: "utf8" }).trim(),
    sign: (file) => { rmSync(`${file}.sig`, { force: true }); execFileSync("ssh-keygen", ["-Y", "sign", "-q", "-f", key, "-n", INDEX_NAMESPACE, file]); },
  };
}

// A catalogue folder with one local skill (version picks its SKILL.md text), signed with a throwaway key.
async function catalogue(dir, keys, { body = SKILL, generatedAt = "2026-12-18T00:00:00.000Z" } = {}) {
  await fs.mkdir(path.join(dir, "own", "demo-skill"), { recursive: true });
  await fs.writeFile(path.join(dir, "own", "demo-skill", "SKILL.md"), body);
  await fs.writeFile(path.join(dir, "own", "LICENSE"), MIT);
  const files = [
    { path: "LICENSE", from: "own/LICENSE", sha256: sha256(MIT), bytes: Buffer.byteLength(MIT) },
    { path: "SKILL.md", from: "own/demo-skill/SKILL.md", sha256: sha256(body), bytes: Buffer.byteLength(body) },
  ];
  const index = {
    format: 1, generatedAt,
    skills: { "demo-skill": { title: "Demo", description: "Demo skill", kinds: ["web-app"], license: "MIT", source: { repo: "local", commit: COMMIT, path: "own/demo-skill" }, files, contentHash: contentHash(files), review: { verdict: "passed", scripts: [] }, engines: { claude: "full" } } },
    packs: { "web-app": { skills: ["demo-skill", "missing"], preset: "auto", review: "main" } },
  };
  await fs.writeFile(path.join(dir, "index.json"), JSON.stringify(index));
  keys.sign(path.join(dir, "index.json"));
  return index;
}

async function setup(t) {
  const dir = await tempDir(t, "noyau-certified-");
  const keys = signer(dir);
  const bundledDir = path.join(dir, "catalog");
  await catalogue(bundledDir, keys);
  const projectRoot = path.join(dir, "project");
  await fs.mkdir(projectRoot);
  const manager = new SkillsManager({ dataDir: path.join(dir, "data"), home: path.join(dir, "home"), projects: () => [{ id: "p1", name: "P1", root: projectRoot }] });
  const certified = new CertifiedSkills({ manager, bundledDir, remoteUrl: null, publicKey: keys.publicKey });
  return { dir, keys, bundledDir, projectRoot, manager, certified };
}

test("verifyIndex refuses an unsigned, re-signed or tampered index", async (t) => {
  const dir = await tempDir(t, "noyau-certified-sig-");
  const keys = signer(dir);
  const other = signer(await tempDir(t, "noyau-certified-other-"));
  await catalogue(dir, keys);
  const bytes = await fs.readFile(path.join(dir, "index.json"));
  const signature = await fs.readFile(path.join(dir, "index.json.sig"), "utf8");
  const index = await verifyIndex(bytes, signature, { publicKey: keys.publicKey });
  assert.deepEqual(index.packs["web-app"].skills, ["demo-skill"]);
  await assert.rejects(verifyIndex(bytes, signature, { publicKey: other.publicKey }), /signature is invalid/);
  await assert.rejects(verifyIndex(Buffer.from(bytes.toString().replace("Demo skill", "Evil skill")), signature, { publicKey: keys.publicKey }), /signature is invalid/);
  const raw = JSON.parse(bytes);
  raw.skills["demo-skill"].files[1].sha256 = "0".repeat(64);
  assert.throws(() => parseIndex(Buffer.from(JSON.stringify(raw))), /content hash does not match/);
  raw.skills["demo-skill"].source.commit = "main";
  assert.throws(() => parseIndex(Buffer.from(JSON.stringify(raw))), /not pinned/);
});

test("the catalogue shipped with Noyau is signed by the release key and matches its own files", async () => {
  const index = await verifyIndex(await fs.readFile(path.join(BUNDLED_DIR, "index.json")), await fs.readFile(path.join(BUNDLED_DIR, "index.json.sig"), "utf8"));
  assert.ok(Object.keys(index.skills).length >= 10);
  for (const kind of ["web-app", "website", "api", "mobile", "scripts", "non-code"]) assert.ok(index.packs[kind]?.skills.length, `pack for ${kind}`);
  for (const entry of Object.values(index.skills).filter((item) => item.source.repo === "local")) {
    for (const file of entry.files) assert.equal(sha256(await fs.readFile(path.join(BUNDLED_DIR, file.from))), file.sha256, `${entry.id}/${file.path}`);
  }
});

test("enable refuses a file that does not match its pinned hash and never replaces a user's skill", async (t) => {
  const { bundledDir, projectRoot, certified } = await setup(t);
  await fs.mkdir(path.join(projectRoot, ".agents", "skills", "demo-skill"), { recursive: true });
  await fs.writeFile(path.join(projectRoot, ".agents", "skills", "demo-skill", "SKILL.md"), "mine");
  await assert.rejects(certified.enable("project:p1", "demo-skill"), /already exists here and is not the certified one/);
  await assert.rejects(fs.access(path.join(projectRoot, ".claude", "skills", "demo-skill")));
  await fs.rm(path.join(projectRoot, ".agents"), { recursive: true });

  await fs.writeFile(path.join(bundledDir, "own", "demo-skill", "SKILL.md"), `${SKILL}tampered`);
  await assert.rejects(certified.enable("project:p1", "demo-skill"), /does not match the certified version/);
  await assert.rejects(fs.access(path.join(projectRoot, ".claude", "skills", "demo-skill")));
  await assert.rejects(certified.enable("engine:claude", "demo-skill"), /Scope not found|global skills, a project or an agent/);
  const results = await certified.enableMany("project:p1", ["demo-skill", "unknown"]);
  assert.deepEqual(results.map((item) => [item.id, item.ok]), [["demo-skill", false], ["unknown", false]]);
});
