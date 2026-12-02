import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RUNNER_FILES } from "../runner/protocol.mjs";
import { checkArtifacts, signArtifacts, signTag } from "./sign-release-tag.mjs";
import { withSpdx } from "./publish-public.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// Minimal release tree signed with a throwaway key.
async function releaseRepo(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "repo");
  for (const sub of ["runner", "scripts", "release-keys"]) await fs.mkdir(path.join(repo, sub), { recursive: true });
  for (const name of RUNNER_FILES) await fs.copyFile(path.join(ROOT, "runner", name), path.join(repo, "runner", name));
  await fs.copyFile(path.join(ROOT, "scripts", "install.sh"), path.join(repo, "scripts", "install.sh"));
  await fs.writeFile(path.join(repo, "package.json"), JSON.stringify({ name: "noyau", version: "1.2.3" }));
  const key = path.join(dir, "release");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key]);
  const signers = path.join(repo, "release-keys", "allowed_signers");
  await fs.writeFile(signers, `noyau-release namespaces="git,file,noyau-runner" ${(await fs.readFile(`${key}.pub`, "utf8")).trim()}\n`);
  git(dir, "init", "-q", "-b", "main", repo);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.invalid");
  return { repo, key, signers };
}

test("sign then check: runner package, install.sh and its checksum; a changed file is caught", async (t) => {
  const { repo, key, signers } = await releaseRepo(t);
  await assert.rejects(checkArtifacts({ repo, signers }), /bundle\.sig absent ou périmé/);
  const { files, digest } = await signArtifacts({ repo, key });
  assert.deepEqual(files, ["runner/bundle.sig", "scripts/install.sh.sig", "scripts/install.sh.sha256"]);
  assert.equal((await checkArtifacts({ repo, signers })).digest, digest);
  // Deterministic signatures: re-signing unchanged files leaves them byte-identical.
  const before = await fs.readFile(path.join(repo, "runner", "bundle.sig"), "utf8");
  await signArtifacts({ repo, key });
  assert.equal(await fs.readFile(path.join(repo, "runner", "bundle.sig"), "utf8"), before);
  await fs.appendFile(path.join(repo, "scripts", "install.sh"), "\n# changed\n");
  await assert.rejects(checkArtifacts({ repo, signers }), /install\.sh\.sig absent ou périmé/);
  await signArtifacts({ repo, key });
  await fs.appendFile(path.join(repo, "runner", "noyau-runner.mjs"), "\n// changed\n");
  await assert.rejects(checkArtifacts({ repo, signers }), /bundle\.sig/);
});

test("tag: signed annotated tag verified with the allowed signers, refusals before signing", async (t) => {
  const { repo, key, signers } = await releaseRepo(t);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "unsigned artifacts");
  await assert.rejects(signTag({ repo, tag: "v1.2.3", key, signers }), /absent ou périmé/);
  await signArtifacts({ repo, key });
  await assert.rejects(signTag({ repo, tag: "v1.2.3", key, signers }), /non commitées/);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "release 1.2.3");
  await assert.rejects(signTag({ repo, tag: "v9.9.9", key, signers }), /package\.json annonce 1\.2\.3/);
  await assert.rejects(signTag({ repo, tag: "1.2.3", key, signers }), /Étiquette invalide/);
  const result = await signTag({ repo, tag: "v1.2.3", key, signers });
  assert.equal(result.commit, git(repo, "rev-parse", "HEAD"));
  assert.equal(git(repo, "cat-file", "-t", "v1.2.3"), "tag");
  git(repo, "-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${signers}`, "tag", "-v", "v1.2.3");
  await assert.rejects(signTag({ repo, tag: "v1.2.3", key, signers }), /existe déjà/);
});

test("the public export leaves signed files byte-identical (SPDX line already present)", async () => {
  for (const file of [...RUNNER_FILES.map((name) => `runner/${name}`), "scripts/install.sh"]) {
    const content = await fs.readFile(path.join(ROOT, file), "utf8");
    assert.equal(withSpdx(file, content), content, file);
  }
});
