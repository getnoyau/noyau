// SPDX-License-Identifier: AGPL-3.0-only
// Préparation d'un plugin tiers avant installation : copie depuis un dossier local, une archive .tgz ou un dépôt Git (HTTPS),
// puis contrôles (manifest, liens symboliques, taille, fichiers déclarés). Rien n'est exécuté à cette étape.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { isPrivateAddress } from "./git-url-guard.js";
import { MANIFEST_FILE, validateManifest } from "../shared/plugin-manifest.js";
import { checkPackageImages } from "./plugin-assets.js";

export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 2000;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

function run(command, args, { cwd, timeoutMs = 60_000, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => { if (out.length < 2_000_000) out += chunk; });
    child.stderr.on("data", (chunk) => { if (err.length < 20_000) err += chunk; });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(fail(`${command} : ${err.trim().split("\n").pop() || `code ${code}`}`)); });
  });
}

// Parcourt le paquet : refuse liens symboliques et fichiers spéciaux, compte la taille.
async function inspect(dir) {
  let bytes = 0, files = 0;
  const walk = async (current) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) throw fail(`Lien symbolique refusé : ${path.relative(dir, full)}.`);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.isFile()) throw fail(`Fichier spécial refusé : ${path.relative(dir, full)}.`);
      bytes += (await fs.stat(full)).size;
      files += 1;
      if (bytes > MAX_PACKAGE_BYTES) throw fail("Le plugin dépasse 20 Mo.", 413);
      if (files > MAX_FILES) throw fail(`Le plugin dépasse ${MAX_FILES} fichiers.`, 413);
    }
  };
  await walk(dir);
  return { bytes, files };
}

const exists = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);

// Le manifest est à la racine, ou dans l'unique dossier de l'archive (ex. package/ d'un npm pack).
async function findRoot(dir) {
  if (await exists(path.join(dir, MANIFEST_FILE))) return dir;
  const entries = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => !entry.name.startsWith("."));
  if (entries.length === 1 && entries[0].isDirectory() && await exists(path.join(dir, entries[0].name, MANIFEST_FILE))) return path.join(dir, entries[0].name);
  throw fail(`${MANIFEST_FILE} introuvable à la racine du plugin.`);
}

async function extractArchive(data, target) {
  const file = `${target}.tgz`;
  await fs.writeFile(file, data, { mode: 0o600 });
  try {
    const listing = await run("tar", ["-tvzf", file], { timeoutMs: 30_000 });
    for (const line of listing.split("\n").filter(Boolean)) {
      if (!"-d".includes(line[0])) throw fail("L'archive contient un lien ou un fichier spécial.");
      const name = line.split(/\s+/).slice(5).join(" ");
      if (name.startsWith("/") || name.split("/").includes("..")) throw fail("L'archive contient un chemin hors du plugin.");
    }
    await fs.mkdir(target, { recursive: true });
    await run("tar", ["-xzf", file, "-C", target, "--no-same-owner", "--no-same-permissions"], { timeoutMs: 60_000 });
  } finally {
    await fs.rm(file, { force: true });
  }
}

// Same block list as the Git and GitLab guards, NAT64 (64:ff9b::/96) and 6to4 (2002::/16) prefixes included.
export function isPublicAddress(address) {
  return !isPrivateAddress(address);
}

export async function validateGitRemoteUrl(url, lookup = (host) => dns.lookup(host, { all: true })) {
  if (!/^https:\/\/[^\s@]+$/i.test(url)) throw fail("Seules les adresses Git en https:// sont acceptées.");
  let parsed;
  try { parsed = new URL(url); } catch { throw fail("Adresse Git invalide."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname) throw fail("Adresse Git invalide.");
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || /(?:^|\.)(?:localhost|local|internal|lan)$/i.test(host)) throw fail("Adresse Git locale interdite.");
  if (net.isIP(host)) {
    if (!isPublicAddress(host)) throw fail("Adresse réseau non publique interdite.");
    return parsed.href;
  }
  const records = await lookup(host).catch(() => []);
  if (!records.length || records.some((entry) => !isPublicAddress(entry.address))) throw fail("Hôte Git résolu vers une adresse privée interdit.");
  return parsed.href;
}

const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", HOME: "/nonexistent" };
const gitSafety = (protocols) => ["-c", "protocol.allow=never", ...protocols.flatMap((protocol) => ["-c", `protocol.${protocol}.allow=always`]), "-c", "http.followRedirects=false", "-c", "core.hooksPath=/dev/null"];
export const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// Refuses the checkout unless HEAD is exactly the pinned commit.
export async function assertPinnedHead(dir, commit) {
  const head = (await run("git", ["-C", dir, "rev-parse", "--verify", "HEAD^{commit}"], { timeoutMs: 30_000, env: GIT_ENV })).trim().toLowerCase();
  if (head !== String(commit).toLowerCase()) throw fail(`Commit inattendu : ${head.slice(0, 12)} au lieu de ${String(commit).slice(0, 12)}.`, 422);
  return head;
}

// Fetches exactly one commit by its full hash (never a moving branch or tag), then checks HEAD before dropping .git.
export async function checkoutPinnedCommit(url, commit, target, { validateUrl = validateGitRemoteUrl, protocols = ["https"] } = {}) {
  const sha = String(commit || "").toLowerCase();
  if (!COMMIT_SHA.test(sha)) throw fail("Commit épinglé invalide (empreinte complète attendue).");
  const safeUrl = await validateUrl(url);
  const git = (args, timeoutMs = 90_000) => run("git", [...gitSafety(protocols), ...args], { timeoutMs, env: GIT_ENV });
  await fs.mkdir(target, { recursive: true });
  await git(["-C", target, "init", "-q"], 30_000);
  await git(["-C", target, "fetch", "-q", "--depth", "1", "--no-tags", "--", safeUrl, sha]);
  await git(["-C", target, "-c", "advice.detachedHead=false", "checkout", "-q", "--detach", "FETCH_HEAD"], 30_000);
  await assertPinnedHead(target, sha);
  await fs.rm(path.join(target, ".git"), { recursive: true, force: true });
  return sha;
}

async function cloneGit(url, ref, target, commit) {
  if (commit) return checkoutPinnedCommit(url, commit, target);
  const safeUrl = await validateGitRemoteUrl(url);
  if (ref && !/^[A-Za-z0-9._/-]{1,100}$/.test(ref)) throw fail("Branche ou étiquette invalide.");
  const args = [...gitSafety(["https"]), "clone", "--depth", "1", "--no-tags", "--single-branch", ...(ref ? ["--branch", ref] : []), "--", safeUrl, target];
  await run("git", args, { timeoutMs: 90_000, env: GIT_ENV });
  await fs.rm(path.join(target, ".git"), { recursive: true, force: true });
}

// Renvoie { dir, root, manifest, warnings, bytes, files } ; dir est le dossier de préparation à supprimer en cas d'abandon.
export async function stagePackage(source, stagingDir, { official = false } = {}) {
  await fs.mkdir(stagingDir, { recursive: true });
  const dir = path.join(stagingDir, crypto.randomUUID());
  try {
    if (source?.kind === "folder") {
      const from = String(source.path || "");
      if (!path.isAbsolute(from)) throw fail("Indiquez le chemin absolu du dossier sur le serveur.");
      const stat = await fs.lstat(from).catch(() => null);
      if (!stat?.isDirectory()) throw fail("Dossier introuvable sur le serveur.");
      await inspect(from);
      await fs.cp(from, dir, { recursive: true, filter: (file) => path.basename(file) !== ".git" });
    } else if (source?.kind === "archive") {
      if (!Buffer.isBuffer(source.data) || !source.data.length) throw fail("Archive vide.");
      if (source.data.length > MAX_PACKAGE_BYTES) throw fail("L'archive dépasse 20 Mo.", 413);
      await extractArchive(source.data, dir);
    } else if (source?.kind === "git") {
      await cloneGit(String(source.url || ""), source.ref ? String(source.ref) : "", dir, source.commit ? String(source.commit) : "");
    } else throw fail("Source inconnue : dossier, archive ou git.");
    const { bytes, files } = await inspect(dir);
    const root = await findRoot(dir);
    let raw;
    try { raw = JSON.parse(await fs.readFile(path.join(root, MANIFEST_FILE), "utf8")); } catch { throw fail(`${MANIFEST_FILE} n'est pas un JSON valide.`); }
    const { ok, errors, warnings, manifest } = validateManifest(raw, { bundled: false, official });
    if (!ok) throw fail(`Manifest invalide : ${errors.join(" ")}`, 422);
    if (manifest.server && !await exists(path.join(root, manifest.server))) throw fail(`Point d'entrée introuvable : ${manifest.server}.`, 422);
    for (const view of manifest.contributes.views || []) if (view.entry && !await exists(path.join(root, view.entry))) throw fail(`Vue introuvable : ${view.entry}.`, 422);
    const images = await checkPackageImages(root);
    if (images.length) throw fail(images.join(" "), 422);
    return { dir, root, manifest, warnings, bytes, files };
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
}
