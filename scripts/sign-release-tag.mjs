#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Release signing with the dedicated SSH key (release-keys/README.md). Nothing is ever pushed.
//   node scripts/sign-release-tag.mjs sign  [--repo <dir>]          runner/bundle.sig, scripts/install.sh.sig, scripts/install.sh.sha256
//   node scripts/sign-release-tag.mjs check [--repo <dir>]          verifies those files against release-keys/allowed_signers
//   node scripts/sign-release-tag.mjs tag vX.Y.Z [--repo <dir>]     signed annotated tag on HEAD, then `git tag -v`
// --repo defaults to this checkout; use the public export clone when tagging what gets published.
// Key: ~/.ssh/noyau_release_signing (or NOYAU_RELEASE_KEY / --key).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_NAMESPACE, BUNDLE_SIGNATURE_FILE, RUNNER_FILES, bundleManifest, verifyBundle } from "../apps/runner/protocol.mjs";
import { isMainScript } from "./main-script.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_KEY = process.env.NOYAU_RELEASE_KEY || path.join(os.homedir(), ".ssh", "noyau_release_signing");
export const SIGNER = "noyau-release";
const INSTALLER = "scripts/install.sh";

const run = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim();
const readRunner = (repo) => (name) => fs.readFile(path.join(repo, "apps", "runner", name));

/** Public keys allowed to sign releases, from an allowed_signers file. */
export async function signerKeys(file) {
  return (await fs.readFile(file, "utf8")).split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"))
    .map((line) => line.match(/(ssh-ed25519 [A-Za-z0-9+/=]+)/)?.[1]).filter(Boolean);
}

async function sshSign(key, file, namespace) {
  await fs.rm(`${file}.sig`, { force: true });
  run("ssh-keygen", ["-Y", "sign", "-q", "-f", key, "-n", namespace, file]);
  return `${file}.sig`;
}

/** Signs the runner package and the installer of repo. ed25519 signatures are deterministic: unchanged files give unchanged signatures. */
export async function signArtifacts({ repo = ROOT, key = DEFAULT_KEY } = {}) {
  await fs.access(key).catch(() => { throw new Error(`Signing key not found: ${key}`); });
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sign-"));
  try {
    const manifest = path.join(scratch, "manifest");
    await fs.writeFile(manifest, await bundleManifest(readRunner(repo)));
    await fs.copyFile(await sshSign(key, manifest, BUNDLE_NAMESPACE), path.join(repo, "apps", "runner", BUNDLE_SIGNATURE_FILE));
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
  const installer = path.join(repo, INSTALLER);
  await sshSign(key, installer, "file");
  const digest = crypto.createHash("sha256").update(await fs.readFile(installer)).digest("hex");
  await fs.writeFile(`${installer}.sha256`, `${digest}  install.sh\n`);
  return { files: [`apps/runner/${BUNDLE_SIGNATURE_FILE}`, `${INSTALLER}.sig`, `${INSTALLER}.sha256`], digest };
}

/** Throws unless the runner package, install.sh and its checksum are signed by a key of signers. */
export async function checkArtifacts({ repo = ROOT, signers = path.join(ROOT, "release-keys", "allowed_signers") } = {}) {
  const keys = await signerKeys(signers);
  if (!keys.length) throw new Error(`No Ed25519 keys in ${signers}.`);
  const signature = await fs.readFile(path.join(repo, "apps", "runner", BUNDLE_SIGNATURE_FILE), "utf8").catch(() => "");
  let runnerOk = false;
  for (const key of keys) if (await verifyBundle(readRunner(repo), signature, key)) runnerOk = true;
  if (!runnerOk) throw new Error(`apps/runner/${BUNDLE_SIGNATURE_FILE} is missing or outdated (${RUNNER_FILES.join(", ")}). Run 'sign', then commit.`);
  const installer = path.join(repo, INSTALLER);
  try {
    run("ssh-keygen", ["-Y", "verify", "-f", signers, "-I", SIGNER, "-n", "file", "-s", `${installer}.sig`], { input: await fs.readFile(installer), stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    throw new Error(`${INSTALLER}.sig is missing or outdated. Run 'sign', then commit.`);
  }
  const digest = crypto.createHash("sha256").update(await fs.readFile(installer)).digest("hex");
  const published = (await fs.readFile(`${installer}.sha256`, "utf8").catch(() => "")).split(/\s+/)[0];
  if (published !== digest) throw new Error(`${INSTALLER}.sha256 is missing or outdated. Run 'sign', then commit.`);
  return { digest };
}

/** Creates the signed annotated tag on HEAD of repo and verifies it. Refuses a dirty tree, a version mismatch or stale artifacts. */
export async function signTag({ repo = ROOT, tag, key = DEFAULT_KEY, signers = path.join(ROOT, "release-keys", "allowed_signers") }) {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag || "");
  if (!match) throw new Error(`Invalid tag '${tag}' (expected vX.Y.Z).`);
  const version = JSON.parse(await fs.readFile(path.join(repo, "package.json"), "utf8")).version;
  if (version !== match[1]) throw new Error(`package.json specifies ${version}, not ${match[1]}.`);
  if (run("git", ["-C", repo, "status", "--porcelain"])) throw new Error(`${repo} has uncommitted changes.`);
  if (run("git", ["-C", repo, "tag", "--list", tag])) throw new Error(`Tag ${tag} already exists.`);
  await checkArtifacts({ repo, signers });
  // Public tags show the tagger: only a GitHub noreply address set in the repo's own config, never the machine's global one.
  const email = (() => { try { return run("git", ["-C", repo, "config", "--local", "user.email"]); } catch { return ""; } })();
  if (!email.endsWith("@users.noreply.github.com")) throw new Error(`${repo} needs a local GitHub noreply address (git config --local user.email …@users.noreply.github.com).`);
  run("git", ["-C", repo, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", tag, "-m", `Noyau ${match[1]}`]);
  try {
    run("git", ["-C", repo, "-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${signers}`, "tag", "-v", tag]);
  } catch (error) {
    run("git", ["-C", repo, "tag", "-d", tag]);
    throw new Error(`Invalid signature for ${tag}; tag deleted: ${String(error.stderr || error.message).trim()}`);
  }
  return { tag, commit: run("git", ["-C", repo, "rev-parse", `${tag}^{commit}`]) };
}

if (isMainScript(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args.splice(index, 2)[1] : null; };
  const repo = path.resolve(option("--repo") || ROOT);
  const key = option("--key") || DEFAULT_KEY;
  const [command, tag] = args;
  try {
    if (command === "sign") {
      const result = await signArtifacts({ repo, key });
      console.log(`Signed: ${result.files.join(", ")}\nSHA-256 install.sh: ${result.digest}`);
    } else if (command === "check") {
      const result = await checkArtifacts({ repo });
      console.log(`Signatures are valid. install.sh SHA-256: ${result.digest}`);
    } else if (command === "tag") {
      const result = await signTag({ repo, tag, key });
      console.log(`${result.tag} signed and verified on ${result.commit.slice(0, 12)} (not pushed).`);
    } else {
      console.log("Usage: sign-release-tag.mjs sign | check | tag vX.Y.Z  [--repo <dir>] [--key <private key>]");
      process.exit(command ? 1 : 0);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
