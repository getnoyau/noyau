// SPDX-License-Identifier: AGPL-3.0-only
// Network git for connected accounts. Transfers go through a Noyau-owned bare mirror, so the token never meets the project's
// .git/config, hooks or remote URL: the project repo only ever talks to the mirror on disk.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { providerError, validBranch } from "./git-provider-api.js";
import { git as projectGit } from "./git-review.js";
import { assertPublicHost } from "./git-url-guard.js";
import { projectExecFile } from "./project-exec.js";
import { swallow } from "./observability.js";

const execFileAsync = promisify(execFile);
const PROJECT_ID = /^[\w.-]{1,120}$/;
const PASSTHROUGH = ["PATH", "HOME", "TMPDIR", "SYSTEMROOT", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "GIT_SSL_CAINFO"];

export function authHeader(provider, token) {
  const user = provider === "gitlab" ? "oauth2" : "x-access-token";
  return `Authorization: Basic ${Buffer.from(`${user}:${token}`).toString("base64")}`;
}

/**
 * Environment of one git child process. User and system config are ignored (an agent could add url.insteadOf or a proxy there),
 * redirects are not followed, only https (or local file for mirror hops) is allowed. The token never goes in here: it lives in
 * `authFile`, a 0600 config file that is the only global config of that one call (see authConfig).
 */
export function gitEnv({ authFile = null, local = false, insecureHttp = false, safeDirectory = null } = {}) {
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: authFile || "/dev/null", LC_ALL: "C", GCM_INTERACTIVE: "never" };
  for (const key of PASSTHROUGH) if (process.env[key] !== undefined) env[key] = process.env[key];
  const config = [
    ["credential.helper", ""], ["core.hooksPath", "/dev/null"], ["core.askPass", ""], ["http.followRedirects", "false"],
    ["protocol.allow", "never"], ["protocol.https.allow", "always"],
  ];
  if (insecureHttp) config.push(["protocol.http.allow", "always"]);
  if (local) config.push(["protocol.file.allow", "always"]);
  // A repository written by the isolated agent user, read over file://: git would refuse it as another user's.
  if (safeDirectory) config.push(["safe.directory", safeDirectory]);
  env.GIT_CONFIG_COUNT = String(config.length);
  config.forEach(([key, value], index) => { env[`GIT_CONFIG_KEY_${index}`] = key; env[`GIT_CONFIG_VALUE_${index}`] = value; });
  return env;
}

// Config body that scopes the header to the server's origin. Origins come from URL parsing: nothing to escape.
export function authConfig(origin, header) {
  if (!/^https?:\/\/[^\s"\\]+$/.test(String(origin)) || /[\r\n]/.test(String(header))) throw providerError("Adresse du serveur Git invalide.");
  return `[http "${origin}/"]\n\textraHeader = ${header}\n`;
}

export function scrub(text, secrets) {
  let out = String(text || "");
  for (const secret of secrets.filter((item) => item && item.length >= 6)) out = out.split(secret).join("[masqué]");
  return out.replace(/Authorization: [^\s'"]+(?: [^\s'"]+)?/gi, "Authorization: [masqué]");
}

const friendly = (detail) => {
  if (/Authentication failed|could not read Username|401|403|Invalid username or password|HTTP Basic: Access denied/i.test(detail)) return "Accès refusé par le serveur Git : vérifie que le jeton peut lire et écrire ce dépôt.";
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(detail)) return "Le dépôt distant a des commits que tu n'as pas : récupère-les d'abord.";
  if (/protected branch|pre-receive hook declined|GH006|GH013/i.test(detail)) return "Le serveur Git refuse ce push (branche protégée ou règle du dépôt).";
  if (/Remote branch .* not found|couldn't find remote ref/i.test(detail)) return "Branche introuvable sur le dépôt distant.";
  if (/redirect/i.test(detail)) return "Le serveur Git redirige ailleurs : redirection refusée par sécurité.";
  return null;
};

export function createGitRemote({ mirrorsDir, authDir = `${mirrorsDir}-auth`, run = execFileAsync, projectRun = projectExecFile, localGit = projectGit, allowPrivate = () => false, lookup } = {}) {
  const mirrorOf = (projectId) => {
    if (!PROJECT_ID.test(String(projectId || ""))) throw providerError("Projet invalide.");
    return path.join(mirrorsDir, `${projectId}.git`);
  };

  async function exec(args, { env, secrets = [], timeout = 120_000, cwd, runner = run } = {}) {
    try {
      const { stdout } = await runner("git", args, { env, timeout, cwd, maxBuffer: 20 * 1024 * 1024 });
      return stdout;
    } catch (error) {
      const detail = scrub(String(error.stderr || error.message || ""), secrets).trim().split("\n").slice(-4).join(" ");
      throw providerError(friendly(detail) || detail.slice(0, 400) || "Commande git en échec.", 502);
    }
  }

  // One remote call. The host is checked right before git connects to it. The token sits in a 0600 file of a 0700 Noyau
  // folder for the length of the call only: never in an environment (/proc/<pid>/environ) nor on a command line.
  async function withRemote({ provider, cloneUrl, token }, task) {
    const url = new URL(cloneUrl);
    const privateOk = Boolean(allowPrivate());
    if (url.protocol !== "https:" && !(url.protocol === "http:" && privateOk)) throw providerError("Adresse https:// requise.");
    // Self-hosted servers (GitLab, GitHub Enterprise) are re-checked right before git connects; github.com is fixed.
    if (provider === "gitlab" || url.hostname !== "github.com") await assertPublicHost(url.hostname, { allowPrivate: privateOk, lookup });
    const header = authHeader(provider, token);
    await fs.mkdir(authDir, { recursive: true, mode: 0o700 });
    await fs.chmod(authDir, 0o700);
    const authFile = path.join(authDir, `${crypto.randomBytes(12).toString("hex")}.gitconfig`);
    await fs.writeFile(authFile, authConfig(url.origin, header), { mode: 0o600, flag: "wx" });
    try {
      return await task({ env: gitEnv({ authFile, insecureHttp: url.protocol === "http:" }), secrets: [token, header.slice("Authorization: Basic ".length)] });
    } finally {
      await fs.rm(authFile, { force: true });
    }
  }

  return {
    mirrorOf,

    async clone({ projectId, provider, cloneUrl, token, branch, target }) {
      const mirror = mirrorOf(projectId);
      const name = validBranch(branch);
      await fs.mkdir(mirrorsDir, { recursive: true, mode: 0o700 });
      await fs.rm(mirror, { recursive: true, force: true });
      try {
        await withRemote({ provider, cloneUrl, token }, (remote) => exec(["clone", "--bare", "--quiet", "--", cloneUrl, mirror], { ...remote, timeout: 600_000 }));
        // The checkout belongs to whoever runs agents (the isolated agent user, when on), so it runs as them; its cwd is the
        // empty target so the command sandbox treats it as that new, untrusted project.
        await exec(["clone", "--quiet", "--no-hardlinks", "--branch", name, "--", mirror, target], { env: gitEnv({ local: true, safeDirectory: mirror }), timeout: 600_000, runner: projectRun, cwd: target });
        await localGit(target, ["remote", "set-url", "origin", cloneUrl], { discover: true });
      } catch (error) {
        await fs.rm(mirror, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      return { mirror, branch: name };
    },

    // Remote heads land in the mirror (token), then in the project's origin/* (no token, local hop).
    async fetch({ projectId, provider, cloneUrl, token, top }) {
      const mirror = mirrorOf(projectId);
      await withRemote({ provider, cloneUrl, token }, (remote) => exec(["--git-dir", mirror, "fetch", "--quiet", "--prune", "--", cloneUrl, "+refs/heads/*:refs/heads/*"], { ...remote, timeout: 300_000 }));
      // Project-side commands run through the pinned helper, so a member's scope still applies.
      await localGit(top, ["fetch", "--quiet", "--prune", "--", mirror, "+refs/heads/*:refs/remotes/origin/*"], { timeout: 300_000 });
      return { fetched: true };
    },

    // The branch is copied from the project into the mirror's private namespace, then pushed from there without force.
    async push({ projectId, provider, cloneUrl, token, top, branch }) {
      const mirror = mirrorOf(projectId);
      const name = validBranch(branch);
      try { await fs.access(mirror); } catch { throw providerError("Miroir du dépôt absent : reclone le projet depuis son dépôt.", 409); }
      await exec(["--git-dir", mirror, "fetch", "--quiet", "--no-tags", "--", top, `+refs/heads/${name}:refs/noyau/out/${name}`], { env: gitEnv({ local: true, safeDirectory: top }), timeout: 300_000 });
      await withRemote({ provider, cloneUrl, token }, (remote) => exec(["--git-dir", mirror, "push", "--quiet", "--porcelain", "--", cloneUrl, `refs/noyau/out/${name}:refs/heads/${name}`], { ...remote, timeout: 300_000 }));
      await exec(["--git-dir", mirror, "update-ref", `refs/heads/${name}`, `refs/noyau/out/${name}`], { env: gitEnv() }).catch(swallow("git-remote.mirror.update-ref"));
      await localGit(top, ["update-ref", `refs/remotes/origin/${name}`, `refs/heads/${name}`], { allowFail: true });
      await localGit(top, ["config", `branch.${name}.remote`, "origin"], { allowFail: true });
      await localGit(top, ["config", `branch.${name}.merge`, `refs/heads/${name}`], { allowFail: true });
      return { pushed: true, branch: name };
    },

    async remove(projectId) {
      await fs.rm(mirrorOf(projectId), { recursive: true, force: true });
    },
  };
}
