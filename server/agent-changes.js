// SPDX-License-Identifier: AGPL-3.0-only
// Relecture du travail d'un agent: diff de sa branche (ou de ses modifications non commitées), fusion, PR.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { projectExecFile } from "./project-exec.js";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { openConfined } from "./safe-file.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const MAX_PATCH = 600_000;
const MAX_FILE_PATCH = 80_000;
const MAX_UNTRACKED = 40_000;

export function gitRunner(run = execFileAsync) {
  return async (cwd, args, { timeout = 15000, allowFail = false, truncate = false, env = null } = {}) => {
    try {
      const { stdout } = await run("git", ["-C", cwd, ...args], { timeout, maxBuffer: 20 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) });
      return stdout;
    } catch (error) {
      // Sortie énorme (diff géant): on garde le début plutôt que d'échouer.
      if (truncate && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" && typeof error.stdout === "string") return error.stdout;
      if (allowFail) return null;
      const detail = String(error.stderr || error.message || "").trim().split("\n").slice(-3).join(" ");
      throw new Error(detail || "Commande git en échec.");
    }
  };
}

const within = (parent, child) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

// core.worktree or a .git file lets a member name any host folder as the toplevel: trust only cwd itself, or a plain enclosing repo.
export async function confineTop(cwd, top, git) {
  if (!top) return null;
  const [realCwd, realTop] = await Promise.all([fs.realpath(cwd), fs.realpath(top)]).catch(() => []);
  if (!realCwd || !realTop) return null;
  if (realTop !== realCwd) {
    if (!within(realTop, realCwd)) return null;
    const worktree = await git(cwd, ["config", "--get", "core.worktree"], { allowFail: true });
    if (worktree?.trim()) return null;
  }
  const scope = gitScope.getStore();
  return !scope || await confineGitDirs(cwd, top, git, scope) ? top : null;
}

// Set per request for a sandboxed member's session: the folders that member can write.
const gitScope = new AsyncLocalStorage();
export const withGitScope = (allowed, task) => (allowed ? gitScope.run({ allowed, pins: new Map() }, task) : task());

const realRoots = (roots) => Promise.all(roots.filter(Boolean).map((root) => fs.realpath(root).catch(() => null))).then((list) => list.filter(Boolean));

// A member's .git file or commondir can name a host repository: its git dirs must live in a folder that member can write.
async function confineGitDirs(cwd, top, git, scope) {
  const shown = (await git(cwd, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], { allowFail: true }))?.trim().split("\n");
  if (!shown || shown.length !== 2) return false;
  const [gitDir, commonDir] = await Promise.all(shown.map((dir) => fs.realpath(dir).catch(() => null)));
  const allowed = await realRoots(scope.allowed);
  if (!gitDir || !commonDir || ![gitDir, commonDir].every((dir) => allowed.some((root) => within(root, dir)))) return false;
  scope.pins.set(top, { gitDir, commonDir });
  return true;
}

// Every later git call on a checked toplevel pins it, and in a member's scope its git dirs too: a config or .git edited after the check cannot move them.
export function pinFor(dir) {
  const scope = gitScope.getStore();
  const pin = scope?.pins.get(dir);
  return {
    args: [...(pin ? ["--git-dir", pin.gitDir] : []), "--work-tree", dir],
    env: pin ? { GIT_COMMON_DIR: pin.commonDir } : null,
    refused: Boolean(scope) && !pin,
  };
}

export async function allowedPath(dir) {
  const scope = gitScope.getStore();
  if (!scope) return true;
  const real = await fs.realpath(dir).catch(() => null);
  return Boolean(real) && (await realRoots(scope.allowed)).some((root) => within(root, real));
}

const pinned = (git, top) => async (dir, args, options = {}) => {
  if (dir !== top) return git(dir, args, options);
  const pin = pinFor(top);
  if (pin.refused) throw new Error("Le dépôt git de ce dossier pointe hors du dossier de l'agent.");
  return git(dir, [...pin.args, ...args], pin.env ? { ...options, env: { ...options.env, ...pin.env } } : options);
};

async function trustedTop(cwd, git, { allowFail = true } = {}) {
  const shown = (await git(cwd, ["rev-parse", "--show-toplevel"], { allowFail }))?.trim();
  const top = await confineTop(cwd, shown, git);
  if (!top && shown && !allowFail) throw new Error("Le dépôt git de ce dossier pointe hors du dossier de l'agent.");
  return top ? { top, git: pinned(git, top) } : null;
}

// Untracked names come from git; the file itself is opened confined to the checked toplevel, never through a link.
async function readUntracked(top, name) {
  const opened = await openConfined(path.join(top, name), [top]);
  if (!opened) return null;
  try {
    const buffer = Buffer.alloc(Math.min(opened.stat.size, MAX_UNTRACKED * 4));
    const { bytesRead } = await opened.handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await opened.handle.close().catch(() => {});
  }
}

export function parseWorktrees(text) {
  return String(text || "").split("\n\n").map((block) => {
    const item = {};
    for (const line of block.split("\n")) {
      const [key, ...rest] = line.split(" ");
      if (key === "worktree") item.path = rest.join(" ");
      if (key === "branch") item.branch = rest.join(" ").replace(/^refs\/heads\//, "");
    }
    return item;
  }).filter((item) => item.path);
}

// Découpe un patch git par fichier; chaque morceau garde son en-tête pour l'affichage.
export function splitPatch(patch) {
  const files = new Map();
  for (const chunk of String(patch || "").split(/^(?=diff --git )/m)) {
    const head = chunk.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    if (!head) continue;
    const text = chunk.length > MAX_FILE_PATCH ? `${chunk.slice(0, MAX_FILE_PATCH)}\n… (diff tronqué)` : chunk;
    files.set(head[2], text);
  }
  return files;
}

export function parseNumstat(text) {
  return String(text || "").split("\n").filter(Boolean).map((line) => {
    const [added, removed, ...rest] = line.split("\t");
    let file = rest.join("\t");
    // Renommage: "dir/{old => new}/f" ou "old => new".
    if (file.includes(" => ")) file = file.replace(/\{[^}]*? => ([^}]*)\}/, "$1").replace(/^.* => /, "").replace(/\/\//g, "/");
    return { path: file, added: added === "-" ? null : Number(added), removed: removed === "-" ? null : Number(removed) };
  });
}

async function baseBranch(git, cwd, branch, worktrees) {
  const configured = branch && (await git(cwd, ["config", "--get", `branch.${branch}.noyauBase`], { allowFail: true }))?.trim();
  if (configured) return configured;
  const main = worktrees[0]?.branch;
  if (main && main !== branch) return main;
  // Agent dans le dossier principal sur sa branche de travail (dev, main…): rien à comparer à une autre branche.
  if (main && main === branch) return branch;
  const remote = (await git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true }))?.trim();
  if (remote) return remote.replace(/^origin\//, "");
  for (const name of ["main", "master"]) if (await git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], { allowFail: true }) !== null) return name;
  return branch;
}

export async function inspectChanges(cwd, { git: runGit = gitRunner(), summary = false } = {}) {
  const trusted = await trustedTop(cwd, runGit);
  if (!trusted) return { repo: false };
  const { top, git } = trusted;
  const branch = (await git(top, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const worktrees = parseWorktrees(await git(top, ["worktree", "list", "--porcelain"], { allowFail: true }));
  const separate = worktrees.length > 0 && path.resolve(worktrees[0].path) !== path.resolve(top);
  const base = await baseBranch(git, top, branch, worktrees);
  const onBranch = branch !== "HEAD" && base && branch !== base;
  const upstream = (await git(top, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { allowFail: true }))?.trim() || null;
  // Branche d'agent: tout depuis le point de départ; sinon ce qui n'est ni commité ni poussé.
  const from = onBranch
    ? (await git(top, ["merge-base", base, "HEAD"], { allowFail: true }))?.trim()
    : upstream ? (await git(top, ["merge-base", upstream, "HEAD"], { allowFail: true }))?.trim() : "HEAD";
  const ref = from || "HEAD";
  const range = ref === "HEAD" ? null : `${ref}..HEAD`;
  const [log, numstat, patch, untracked, status, behindText] = await Promise.all([
    range ? git(top, ["log", "--no-merges", "--format=%h%x09%an%x09%cI%x09%s", range, "-n", "50"]) : "",
    git(top, ["diff", ref, "--numstat", "-M"], { truncate: true }),
    summary ? "" : git(top, ["diff", ref, "-M", "--no-color", "--no-ext-diff"], { truncate: true, timeout: 30000 }),
    git(top, ["ls-files", "--others", "--exclude-standard"], { truncate: true }),
    git(top, ["status", "--porcelain"]),
    onBranch ? git(top, ["rev-list", "--count", `HEAD..${base}`], { allowFail: true }) : null,
  ]);
  const patches = splitPatch(patch.length > MAX_PATCH ? patch.slice(0, MAX_PATCH) : patch);
  const files = parseNumstat(numstat).map((file) => ({ ...file, status: "modified", patch: patches.get(file.path) || "" }));
  for (const file of files) {
    if (/^new file mode/m.test(file.patch)) file.status = "added";
    else if (/^deleted file mode/m.test(file.patch)) file.status = "deleted";
    else if (/^rename from/m.test(file.patch)) file.status = "renamed";
  }
  for (const name of untracked.split("\n").filter(Boolean).slice(0, 100)) {
    if (summary) { files.push({ path: name, status: "untracked", added: null, removed: 0, patch: "" }); continue; }
    const content = await readUntracked(top, name);
    const binary = content === null || content.includes("\u0000");
    const lines = binary ? [] : content.slice(0, MAX_UNTRACKED).split("\n");
    files.push({ path: name, status: "untracked", added: binary ? null : lines.length, removed: 0, patch: binary ? "" : `diff --git a/${name} b/${name}\nnew file (non suivi par git)\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}` });
  }
  const commits = log.split("\n").filter(Boolean).map((line) => { const [hash, author, date, ...subject] = line.split("\t"); return { hash, author, date, subject: subject.join("\t") }; });
  return {
    repo: true, top, branch, base, separate, onBranch, upstream,
    mainPath: worktrees.find((item) => item.branch === base)?.path || null,
    behind: Number(behindText?.trim()) || 0,
    dirty: status.split("\n").filter(Boolean).length,
    commits, files, truncated: patch.length > MAX_PATCH,
  };
}

// The main folder comes from worktree metadata the agent can edit: merge only in the project root or an allowed folder, with its git dirs checked.
async function confineMain(mainPath, roots, runGit) {
  const real = await fs.realpath(mainPath).catch(() => null);
  const allowed = roots?.length ? await realRoots(roots) : null;
  const ok = real && (!allowed || allowed.some((root) => root === real || within(root, real))) && await allowedPath(real)
    && await confineTop(mainPath, mainPath, runGit) === mainPath;
  if (!ok) throw Object.assign(new Error("Le dossier principal de ce dépôt est hors du projet : fusion refusée."), { statusCode: 403 });
  return mainPath;
}

export async function mergeChanges(cwd, { git: runGit = gitRunner(), push = true, roots = null } = {}) {
  const info = await inspectChanges(cwd, { git: runGit });
  if (!info.repo) throw new Error("Ce dossier n'est pas un dépôt git.");
  if (!info.onBranch) throw new Error("L'agent travaille directement sur la branche principale : rien à fusionner.");
  if (info.dirty) throw new Error("L'agent a des modifications non commitées : demande-lui de les commiter avant de fusionner.");
  if (!info.commits.length) throw new Error("Aucun commit à fusionner.");
  const target = info.mainPath ? await confineMain(info.mainPath, roots, runGit) : null;
  const git = target ? pinned(pinned(runGit, info.top), target) : pinned(runGit, info.top);
  if (target) {
    const blocking = (await git(target, ["status", "--porcelain", "--untracked-files=no"])).trim();
    if (blocking) throw new Error(`Le dossier principal (${target}) a des modifications en cours : fusion annulée pour ne rien écraser.`);
    try {
      await git(target, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${info.branch} into ${info.base}`, info.branch], { timeout: 60000 });
    } catch (error) {
      await git(target, ["merge", "--abort"], { allowFail: true });
      throw Object.assign(new Error(`Conflit avec ${info.base} : fusion annulée. Demande à l'agent de mettre sa branche à jour.`), { conflict: true, detail: error.message });
    }
  } else {
    // Branche de base sortie nulle part: seule une avance rapide est sûre sans dossier de travail.
    if (await git(info.top, ["merge-base", "--is-ancestor", info.base, "HEAD"], { allowFail: true }) === null) throw Object.assign(new Error(`${info.base} a avancé : demande à l'agent de mettre sa branche à jour.`), { conflict: true });
    await git(info.top, ["branch", "-f", info.base, "HEAD"]);
  }
  const where = target || info.top;
  const commit = (await git(where, ["rev-parse", "--short", info.base])).trim();
  let pushed = false, pushError = null;
  const upstream = (await git(where, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${info.base}@{u}`], { allowFail: true }))?.trim();
  if (push && upstream) {
    const [remote, ...rest] = upstream.split("/");
    pushed = await git(where, ["push", remote, `${info.base}:${rest.join("/")}`], { timeout: 120000 }).then(() => true, (error) => { pushError = error.message; return false; });
  }
  return { merged: true, base: info.base, branch: info.branch, commit, pushed, pushError, upstream: upstream || null };
}

export async function openPullRequest(cwd, { git: runGit = gitRunner(), run = execFileAsync } = {}) {
  const info = await inspectChanges(cwd, { git: runGit });
  const git = info.repo ? pinned(runGit, info.top) : runGit;
  if (!info.onBranch) throw new Error("L'agent travaille directement sur la branche principale : crée d'abord un dossier séparé.");
  if (!info.commits.length) throw new Error("Aucun commit à proposer.");
  await git(info.top, ["push", "-u", "origin", info.branch], { timeout: 120000 });
  const gh = (args) => run("gh", args, { cwd: info.top, timeout: 60000 }).then(({ stdout }) => stdout.trim());
  const existing = await gh(["pr", "view", info.branch, "--json", "url", "-q", ".url"]).catch(() => "");
  if (existing) return { url: existing, created: false, dirty: info.dirty };
  try {
    const output = await gh(["pr", "create", "--base", info.base, "--head", info.branch, "--fill"]);
    return { url: output.split("\n").find((line) => /^https?:\/\//.test(line)) || output, created: true, dirty: info.dirty };
  } catch (error) {
    throw new Error(`PR impossible : ${String(error.stderr || error.message).trim().split("\n").slice(-2).join(" ")}`);
  }
}

// Retour arrière: tout reste récupérable (remise de côté git ou référence de sauvegarde), rien n'est perdu.
const DISCARD_PREFIX = "Noyau: changements annulés";
const rewindRef = (branch) => `refs/noyau/rewind/${String(branch).replace(/[^\w.-]+/g, "_")}`;

async function findDiscard(git, top, branch) {
  const list = await git(top, ["stash", "list", "--format=%gd%x09%gs"], { allowFail: true }) || "";
  const wanted = `${DISCARD_PREFIX} (${branch})`;
  for (const line of list.split("\n")) {
    const [ref, ...subject] = line.split("\t");
    if (subject.join("\t").includes(wanted)) return ref;
  }
  return null;
}

export async function undoState(cwd, { git: runGit = gitRunner() } = {}) {
  const trusted = await trustedTop(cwd, runGit);
  if (!trusted) return { rewind: false, discard: false };
  const { top, git } = trusted;
  const branch = (await git(top, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const ref = (await git(top, ["rev-parse", "--verify", "-q", rewindRef(branch)], { allowFail: true }))?.trim();
  return { rewind: Boolean(ref), rewindTo: ref ? ref.slice(0, 7) : null, discard: Boolean(await findDiscard(git, top, branch)) };
}

export async function discardChanges(cwd, { git: runGit = gitRunner() } = {}) {
  const { top, git } = await trustedTop(cwd, runGit, { allowFail: false });
  const branch = (await git(top, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (!(await git(top, ["status", "--porcelain"])).trim()) throw new Error("Aucune modification non commitée à annuler.");
  await git(top, ["stash", "push", "--include-untracked", "-m", `${DISCARD_PREFIX} (${branch}) ${new Date().toISOString()}`], { timeout: 60000 });
  return { discarded: true, branch };
}

export async function restoreDiscard(cwd, { git: runGit = gitRunner() } = {}) {
  const { top, git } = await trustedTop(cwd, runGit, { allowFail: false });
  const branch = (await git(top, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const ref = await findDiscard(git, top, branch);
  if (!ref) throw new Error("Aucune annulation à rétablir pour cette branche.");
  try { await git(top, ["stash", "pop", ref], { timeout: 60000 }); }
  catch (error) { throw Object.assign(new Error(`Rétablissement impossible sans écraser des modifications récentes : ${error.message}`), { conflict: true }); }
  return { restored: true };
}

// Revient au commit choisi; les commits retirés restent dans une référence pour pouvoir annuler.
export async function rewindTo(cwd, hash, { git: runGit = gitRunner() } = {}) {
  if (!/^[0-9a-f]{4,40}$/i.test(String(hash || ""))) throw new Error("Commit invalide.");
  const info = await inspectChanges(cwd, { git: runGit });
  if (!info.repo) throw new Error("Ce dossier n'est pas un dépôt git.");
  const git = pinned(runGit, info.top);
  if (info.branch === "HEAD") throw new Error("L'agent n'est sur aucune branche.");
  if (info.dirty) throw new Error("Des modifications ne sont pas commitées : annule-les d'abord ou demande à l'agent de les commiter.");
  const target = (await git(info.top, ["rev-parse", "--verify", "-q", `${hash}^{commit}`], { allowFail: true }))?.trim();
  if (!target) throw new Error("Commit introuvable.");
  const head = (await git(info.top, ["rev-parse", "HEAD"])).trim();
  if (target === head) throw new Error("L'agent est déjà sur ce commit.");
  if (await git(info.top, ["merge-base", "--is-ancestor", target, "HEAD"], { allowFail: true }) === null) throw new Error("Ce commit n'est pas dans l'historique de l'agent.");
  const floor = info.onBranch
    ? (await git(info.top, ["merge-base", info.base, "HEAD"], { allowFail: true }))?.trim()
    : info.upstream ? (await git(info.top, ["merge-base", info.upstream, "HEAD"], { allowFail: true }))?.trim() : null;
  if (!floor || await git(info.top, ["merge-base", "--is-ancestor", floor, target], { allowFail: true }) === null) throw new Error("Retour limité au travail de l'agent : ce commit est avant son point de départ ou déjà poussé.");
  const pushedTip = info.upstream ? (await git(info.top, ["merge-base", info.upstream, "HEAD"], { allowFail: true }))?.trim() : null;
  if (pushedTip && await git(info.top, ["merge-base", "--is-ancestor", pushedTip, target], { allowFail: true }) === null) throw new Error("Des commits à retirer sont déjà poussés : retour arrière refusé pour ne pas réécrire l'historique partagé.");
  await git(info.top, ["update-ref", "-m", "noyau rewind", rewindRef(info.branch), head]);
  await git(info.top, ["reset", "--keep", target]);
  const removed = Number((await git(info.top, ["rev-list", "--count", `${target}..${head}`]))?.trim()) || 0;
  return { rewound: true, to: target.slice(0, 7), from: head.slice(0, 7), removed };
}

export async function restoreRewind(cwd, { git: runGit = gitRunner() } = {}) {
  const { top, git } = await trustedTop(cwd, runGit, { allowFail: false });
  const branch = (await git(top, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const saved = (await git(top, ["rev-parse", "--verify", "-q", rewindRef(branch)], { allowFail: true }))?.trim();
  if (!saved) throw new Error("Aucun retour arrière à annuler.");
  if (await git(top, ["merge-base", "--is-ancestor", "HEAD", saved], { allowFail: true }) === null) throw new Error("L'agent a commité depuis le retour arrière : rétablissement automatique impossible.");
  if ((await git(top, ["status", "--porcelain", "--untracked-files=no"])).trim()) throw new Error("Des modifications ne sont pas commitées : rétablissement annulé pour ne rien écraser.");
  await git(top, ["reset", "--keep", saved]);
  await git(top, ["update-ref", "-d", rewindRef(branch)]);
  return { restored: true, to: saved.slice(0, 7) };
}

// Empreinte bon marché de l'état du dépôt: tant qu'elle ne bouge pas, le diff déjà calculé reste valable.
export async function changesFingerprint(cwd, { git = gitRunner() } = {}) {
  const [head, status, refs, stash] = await Promise.all([
    git(cwd, ["rev-parse", "HEAD"], { allowFail: true }),
    git(cwd, ["status", "--porcelain=v1", "-z"], { allowFail: true, truncate: true }),
    git(cwd, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/noyau", "refs/remotes/origin/HEAD"], { allowFail: true }),
    git(cwd, ["stash", "list", "--format=%H"], { allowFail: true }),
  ]);
  if (head === null && status === null) return null;
  const paths = String(status || "").split("\0").filter(Boolean).map((entry) => entry.slice(3)).slice(0, 400);
  const times = await Promise.all(paths.map((file) => fs.stat(path.join(cwd, file)).then((stat) => `${stat.size}:${stat.mtimeMs}`, () => "-")));
  return [head, status, refs, stash, times.join(",")].join("\n");
}

export class ChangesCache {
  constructor({ max = 60, fingerprint = changesFingerprint } = {}) { Object.assign(this, { max, fingerprint }); this.items = new Map(); }
  async get(cwd, kind, compute) {
    const print = await this.fingerprint(cwd).catch(() => null);
    const key = `${kind}|${cwd}`;
    const hit = this.items.get(key);
    if (print && hit?.print === print) return hit.value;
    const value = await compute();
    if (print) {
      this.items.delete(key);
      this.items.set(key, { print, value });
      if (this.items.size > this.max) this.items.delete(this.items.keys().next().value);
    }
    return value;
  }
}
