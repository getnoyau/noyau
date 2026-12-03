// SPDX-License-Identifier: AGPL-3.0-only
// Mise à jour sûre vers une release : étiquette exacte vérifiée, sauvegarde des données, construction dans un dossier
// à côté, bascule par renommage, redémarrage, contrôle de santé et retour à la version précédente si quelque chose échoue.
// Partagée par « noyau update » et par l'Administration (lancée alors dans un processus détaché, voir update-runner.mjs).
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { compareSemver, parseSemver } from "./update-check.js";
import { swallow } from "./observability.js";

const execFileAsync = promisify(execFile);
const MIN_FREE_BYTES = 1.5 * 1024 ** 3;
const BACKUP_FILE_MAX = 5 * 1024 ** 2;
const BACKUP_TOTAL_MAX = 1024 ** 3;
const BACKUPS_KEPT = 3;
// Gros contenus déposés par les utilisateurs ou régénérables : hors sauvegarde de mise à jour (pas touchés par elle).
const BACKUP_SKIP = new Set(["backups", "update", "project-files", "project-files-trash", "file-deliveries", "captures", "mobile-builds", "noyau-ios-workdir", "e2e-artifacts", "e2e-results", "logo-thumbs", "tmp", "cache"]);
export const RELEASE_KEYS_DIR = "release-keys";

export const UPDATE_STEPS = [
  ["checks", "Vérifications"],
  ["fetch", "Récupération de l'étiquette"],
  ["verify", "Vérification de la signature"],
  ["backup", "Sauvegarde des données"],
  ["prepare", "Copie de la version"],
  ["deps", "Dépendances (npm ci)"],
  ["build", "Construction de l'interface"],
  ["switch", "Bascule"],
  ["restart", "Redémarrage"],
  ["health", "Contrôle de santé"],
];

const fail = (message, code = "refused") => Object.assign(new Error(message), { code });
const exists = (file) => fs.access(file).then(() => true, () => false);
const isInside = (child, parent) => { const relative = path.relative(parent, child); return !relative || (!relative.startsWith("..") && !path.isAbsolute(relative)); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// npm à côté du node qui tourne : sous nvm, un shell non interactif (ou le lanceur noyau) n'a pas npm dans son PATH.
export function childEnv(extra = {}, base = process.env, execPath = process.execPath) {
  const parts = String(base.PATH || "").split(path.delimiter).filter(Boolean);
  const nodeDir = path.dirname(execPath);
  return { ...base, ...extra, PATH: [nodeDir, ...parts.filter((part) => part !== nodeDir)].join(path.delimiter) };
}

export function spawnRun(command, args, { cwd, env, log = console.log } = {}) {
  log(`+ ${[command, ...args].join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: childEnv(env), stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} a échoué (code ${code})`))));
  });
}

export async function capture(command, args, { cwd, env } = {}) {
  const { stdout } = await execFileAsync(command, args, { cwd, env: childEnv(env), maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

const normalizeRemote = (url) => String(url || "").trim().replace(/^git@github\.com:/, "https://github.com/").replace(/^ssh:\/\/git@github\.com\//, "https://github.com/").replace(/\.git$/, "").replace(/\/$/, "").toLowerCase();

/**
 * Comment cette installation se met à jour. inPlace : depuis l'interface ou « noyau update » ;
 * sinon command dit quoi lancer (Docker, npx, paquet sans git, clone d'un autre dépôt).
 */
const installerCommand = (repo, platform) => (platform === "win32"
  ? `irm https://raw.githubusercontent.com/${repo}/main/scripts/install.ps1 | iex`
  : `curl -fsSL https://raw.githubusercontent.com/${repo}/main/scripts/install.sh | sh`);

export async function installKind({ appDir, dataDir = null, env = process.env, repo, read = capture, platform = process.platform }) {
  if (env.NOYAU_CONTAINER) return { kind: "docker", inPlace: false, command: "git pull --ff-only && docker compose up -d --build", reason: "Noyau tourne dans un conteneur construit depuis le clone : mets le clone à jour et reconstruis l'image, depuis le dossier du clone." };
  if (/[\\/]_npx[\\/]/.test(appDir)) return { kind: "npx", inPlace: false, command: `npx github:${repo} start`, reason: "Noyau est lancé par npx : arrête-le puis relance la même commande, npx reprend la dernière version." };
  if (!(await exists(path.join(appDir, ".git")))) return { kind: "package", inPlace: false, command: installerCommand(repo, platform), reason: "Ce dossier n'est pas un dépôt git : réinstalle avec l'installeur pour les mises à jour en un clic." };
  const origin = await read("git", ["-C", appDir, "remote", "get-url", "origin"]).catch(() => "");
  if (normalizeRemote(origin) !== normalizeRemote(`https://github.com/${repo}`)) {
    return { kind: "git-other", inPlace: false, command: null, origin: origin || null, reason: `Ce dossier suit ${origin || "aucun dépôt distant"}, pas ${repo} : pas de mise à jour en place (clone de développement ?).` };
  }
  if (dataDir && isInside(path.resolve(dataDir), path.resolve(appDir))) return { kind: "git", inPlace: false, command: null, reason: "Les données sont dans le dossier de l'application : la bascule les emporterait. Déplace-les (NOYAU_DATA_DIR) avant de mettre à jour." };
  return { kind: "git", inPlace: true, command: "noyau update", origin };
}

/** Clés de confiance livrées dans le dépôt installé (jamais celles de la version téléchargée). */
export async function trustedKeys(appDir) {
  const dir = path.join(appDir, RELEASE_KEYS_DIR);
  const names = await fs.readdir(dir).catch(() => []);
  const allowedSigners = names.includes("allowed_signers") && (await fs.readFile(path.join(dir, "allowed_signers"), "utf8")).split("\n").some((line) => line.trim() && !line.trim().startsWith("#")) ? path.join(dir, "allowed_signers") : null;
  const gpg = names.filter((name) => /\.(asc|gpg)$/.test(name)).map((name) => path.join(dir, name));
  return { allowedSigners, gpg, any: Boolean(allowedSigners || gpg.length) };
}

/**
 * Refuses unless the tag is signed by a trusted key shipped with the installed version. The GitHub API commit is only
 * an extra check: it comes from the same place as the update, so it never replaces the signature.
 */
export async function verifyTag({ appDir, tag, commit, expectedCommit, run, read, tmp = os.tmpdir() }) {
  const keys = await trustedKeys(appDir);
  if (!keys.any) throw fail(`Impossible de vérifier ${tag} : aucune clé de confiance dans ${RELEASE_KEYS_DIR}/, mise à jour refusée. Réinstalle Noyau avec l'installeur.`);
  let home = null;
  try {
    const config = keys.allowedSigners ? ["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${keys.allowedSigners}`] : [];
    let env;
    if (keys.gpg.length) {
      home = await fs.mkdtemp(path.join(tmp, "noyau-gpg-"));
      for (const file of keys.gpg) await read("gpg", ["--homedir", home, "--batch", "--quiet", "--import", file]);
      env = { GNUPGHOME: home };
    }
    await read("git", [...config, "-C", appDir, "tag", "-v", tag], { env });
  } catch {
    throw fail(`L'étiquette ${tag} n'est pas signée par la clé de release de Noyau (${RELEASE_KEYS_DIR}/) ou sa signature est invalide : mise à jour refusée.`);
  } finally {
    if (home) await fs.rm(home, { recursive: true, force: true });
  }
  if (expectedCommit && expectedCommit !== commit) throw fail(`L'étiquette ${tag} pointe vers ${commit.slice(0, 12)}, GitHub annonce ${expectedCommit.slice(0, 12)} : mise à jour refusée.`);
  return { method: "signature" };
}

/** Copie des données avant mise à jour, sans les gros fichiers déposés ; garde les 3 dernières. */
export async function backupData({ dataDir, version, now = Date.now() }) {
  const root = path.join(dataDir, "backups");
  const target = path.join(root, `update-${version}-${new Date(now).toISOString().replace(/[:.]/g, "-")}`);
  let total = 0;
  let skipped = 0;
  const copy = async (from, to, depth) => {
    await fs.mkdir(to, { recursive: true, mode: 0o700 });
    for (const entry of await fs.readdir(from, { withFileTypes: true })) {
      if (depth === 0 && BACKUP_SKIP.has(entry.name)) { skipped += 1; continue; }
      const source = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) await copy(source, dest, depth + 1);
      else if (entry.isFile()) {
        const { size } = await fs.stat(source);
        if (size > BACKUP_FILE_MAX) { skipped += 1; continue; }
        total += size;
        if (total > BACKUP_TOTAL_MAX) throw fail("Sauvegarde des données au-delà de 1 Go : mise à jour arrêtée, rien n'a changé.", "failed");
        await fs.copyFile(source, dest);
      }
    }
  };
  try { await copy(dataDir, target, 0); } catch (error) { await fs.rm(target, { recursive: true, force: true }); throw error; }
  const kept = (await fs.readdir(root)).filter((name) => name.startsWith("update-")).sort((a, b) => a.localeCompare(b));
  // Horodatage ISO dans le nom : même ordre par version puis date ; on retire les plus anciennes par date.
  const byDate = await Promise.all(kept.map(async (name) => [name, (await fs.stat(path.join(root, name))).mtimeMs]));
  for (const [name] of byDate.sort((a, b) => b[1] - a[1]).slice(BACKUPS_KEPT)) await fs.rm(path.join(root, name), { recursive: true, force: true });
  return { dir: target, bytes: total, skipped };
}

async function readVersion(dir) {
  return JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8").catch(() => "{}")).version || null;
}

/** Lit /version.json du serveur local ; suit la redirection vers HTTPS (certificat local, non vérifié ici). */
export function versionProbe({ port, host = "127.0.0.1" }) {
  const target = !host || host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const get = (client, extra = {}) => new Promise((resolve, reject) => {
    const request = client.get({ host: target, port, path: "/version.json", timeout: 5000, headers: { host: `${target.includes(":") ? `[${target}]` : target}:${port}` }, ...extra }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    request.once("timeout", () => request.destroy(new Error("délai dépassé")));
    request.once("error", reject);
  });
  return async () => {
    let answer = await get(http);
    if (answer.status >= 300 && answer.status < 400) answer = await get(https, { rejectUnauthorized: false });
    if (answer.status !== 200) throw new Error(`HTTP ${answer.status}`);
    return JSON.parse(answer.body);
  };
}

/** Interroge le serveur jusqu'à voir la version attendue. */
export async function waitHealthy({ probe, version, timeoutMs = 120_000, intervalMs = 1500 }) {
  const until = Date.now() + timeoutMs;
  let last = "pas de réponse";
  while (Date.now() < until) {
    try {
      const body = await probe();
      if (body?.version === version) return body;
      last = `version ${body?.version}`;
    } catch (error) { last = error.message; }
    await sleep(intervalMs);
  }
  throw fail(`Noyau ${version} ne répond pas (${last}).`, "unhealthy");
}

/**
 * Met à jour appDir vers l'étiquette tag. progress(step, state, detail) suit chaque étape.
 * Échec avant la bascule : rien n'a changé. Échec après : l'ancienne version est remise et relancée.
 */
export async function applyRelease({
  appDir, dataDir, tag, expectedCommit = null, currentVersion = null, implementation, restart = true,
  health = null, run = spawnRun, read = capture, healthTimeoutMs = 120_000, healthIntervalMs = 1500,
  log = console.log, progress = () => {}, freeBytes = null, now = Date.now, npmRetryDelayMs = 5000,
}) {
  let step = "checks";
  const enter = (id, detail = "") => { step = id; progress(id, "running", detail); };
  const done = (detail = "") => progress(step, "done", detail);
  const next = `${appDir}.next`;
  const previous = `${appDir}.previous`;
  let switched = false;
  let from = currentVersion;
  try {
    enter("checks");
    const target = parseSemver(tag);
    if (!target) throw fail(`${tag} n'est pas une étiquette de version.`);
    from ||= await readVersion(appDir);
    if (compareSemver(target, from) <= 0) throw fail(`${tag} n'est pas plus récente que la version installée (${from}) : pas de retour en arrière.`);
    if (!(await exists(path.join(appDir, ".git")))) throw fail(`${appDir} n'est pas un dépôt git.`);
    if (await read("git", ["-C", appDir, "status", "--porcelain", "--untracked-files=no"])) throw fail(`Des fichiers de ${appDir} ont été modifiés à la main : mise à jour refusée (git status pour voir lesquels).`);
    if (dataDir && isInside(path.resolve(dataDir), path.resolve(appDir))) throw fail("Les données sont dans le dossier de l'application : déplace-les avant de mettre à jour.");
    const service = restart ? await implementation?.service?.status().catch(() => null) : null;
    const restartCommand = implementation?.service?.restartCommand?.();
    if (restart && !(service?.installed && restartCommand)) throw fail("Noyau ne tourne pas comme service : arrête-le, lance « noyau update », puis redémarre-le.");
    const free = freeBytes ?? await fs.statfs(path.dirname(appDir)).then((stats) => stats.bavail * stats.bsize, () => Infinity);
    if (free < MIN_FREE_BYTES) throw fail(`Pas assez de place à côté de ${appDir} (${Math.round(free / 1024 ** 2)} Mo libres, 1,5 Go nécessaires).`);
    await fs.rm(next, { recursive: true, force: true });
    done(`${from} → ${target.major}.${target.minor}.${target.patch}${target.pre.length ? `-${target.pre.join(".")}` : ""}`);

    enter("fetch");
    // Sans --force : une étiquette locale déplacée côté serveur fait échouer le fetch au lieu d'être réécrite.
    await run("git", ["-C", appDir, "fetch", "--quiet", "--tags", "origin"], { log });
    const commit = await read("git", ["-C", appDir, "rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]).catch(() => "");
    if (!/^[0-9a-f]{40}$/.test(commit)) throw fail(`L'étiquette ${tag} est introuvable sur le dépôt.`);
    const tagged = JSON.parse(await read("git", ["-C", appDir, "show", `${commit}:package.json`]).catch(() => "{}")).version;
    if (tagged !== tag.replace(/^v/, "")) throw fail(`L'étiquette ${tag} annonce la version ${tagged || "inconnue"} dans package.json : mise à jour refusée.`);
    done(commit.slice(0, 12));

    enter("verify");
    const verified = await verifyTag({ appDir, tag, commit, expectedCommit, run, read });
    done("signature valide");

    enter("backup");
    const backup = dataDir ? await backupData({ dataDir, version: from, now: now() }) : null;
    done(backup ? backup.dir : "aucune donnée");

    enter("prepare");
    await run("git", ["clone", "--quiet", "--no-checkout", appDir, next], { log });
    await run("git", ["-C", next, "checkout", "--quiet", "--detach", commit], { log });
    const origin = await read("git", ["-C", appDir, "remote", "get-url", "origin"]).catch(() => "");
    if (origin) await run("git", ["-C", next, "remote", "set-url", "origin", origin], { log });
    done();

    enter("deps");
    // Up to three tries: npm gives up on a reset connection, a retry restarts from its cache.
    for (let attempt = 1; ; attempt++) {
      try { await run("npm", ["--prefix", next, "ci", "--include=dev", "--no-audit", "--no-fund", "--fetch-retries=5"], { log, env: { NOYAU_SKIP_PREPARE: "1" } }); break; }
      catch (error) { if (attempt >= 3) throw error; log(`npm ci a échoué (${attempt}/3), nouvel essai`); await new Promise((resolve) => setTimeout(resolve, npmRetryDelayMs * attempt)); }
    }
    done();
    enter("build");
    await run("npm", ["--prefix", next, "run", "build"], { log });
    done();

    enter("switch");
    await fs.rm(previous, { recursive: true, force: true });
    await fs.rename(appDir, previous);
    try { await fs.rename(next, appDir); } catch (error) { await fs.rename(previous, appDir); throw error; }
    switched = true;
    done();

    if (!restart) return { from, to: tagged, restarted: false, backup, verified: verified.method };
    enter("restart");
    await run(restartCommand[0], restartCommand[1], { log });
    done();
    enter("health");
    if (health) await waitHealthy({ probe: health, version: tagged, timeoutMs: healthTimeoutMs, intervalMs: healthIntervalMs });
    done();
    return { from, to: tagged, restarted: true, backup, verified: verified.method };
  } catch (error) {
    progress(step, "failed", error.message);
    if (!switched) {
      await fs.rm(next, { recursive: true, force: true }).catch(() => {});
      throw Object.assign(error, { step, rolledBack: false, unchanged: true });
    }
    // Après la bascule : ancienne version remise à sa place, puis relancée.
    progress("rollback", "running", "");
    try {
      await fs.rm(`${appDir}.failed`, { recursive: true, force: true });
      await fs.rename(appDir, `${appDir}.failed`);
      await fs.rename(previous, appDir);
      const restartCommand = implementation?.service?.restartCommand?.();
      if (restart && restartCommand) await run(restartCommand[0], restartCommand[1], { log });
      if (restart && health) await waitHealthy({ probe: health, version: from, timeoutMs: healthTimeoutMs, intervalMs: healthIntervalMs }).catch(swallow("release.rollback.health"));
      progress("rollback", "done", "");
    } catch (rollbackError) {
      progress("rollback", "failed", rollbackError.message);
      throw Object.assign(error, { step, rolledBack: false, rollbackError: rollbackError.message });
    }
    throw Object.assign(error, { step, rolledBack: true });
  }
}
