// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A backup read from "another folder" is outside input: what it says about paths, links and Git is checked before
// anything is written or run with it.
import path from "node:path";
import { ENGINE_SOURCES } from "./catalogue.js";
import { HOLD_FILE } from "./outgoing-hold.js";

export const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
const SYSTEM = ["/bin", "/boot", "/dev", "/etc", "/proc", "/sbin", "/sys", "/usr", "/private/etc", "/System", "/Library"];

/** A plain relative path: no climbing, no empty part, and (in a project) nothing inside Git's own folder. */
export function safeEntry(root, relative) {
  if (typeof relative !== "string" || !relative || relative.includes("\0")) return false;
  const parts = relative.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  const kind = String(root).split(":")[0];
  // Folders of macOS answer to any case.
  if (kind === "data") return parts[0].toLowerCase() !== "backup" && relative.toLowerCase() !== HOLD_FILE;
  if (kind === "home") return ENGINE_SOURCES.some(({ at }) => relative === at || relative.startsWith(`${at}/`));
  // A hook or a setting written into .git would run at the next Git command.
  return (kind === "project" || kind === "repo") && !parts.some((part) => part.toLowerCase() === ".git");
}

/** Whether a project or repository may be restored at this folder on this machine. */
export function safeRoot(folder, { home, dataDir, workspaceRoot, platform = process.platform }) {
  if (typeof folder !== "string" || !path.isAbsolute(folder) || path.normalize(folder) !== folder || folder.includes("\0")) return false;
  const fold = (value) => (value && platform === "darwin" ? value.toLowerCase() : value);
  const within = (child, parent) => inside(fold(child), fold(parent));
  const holds = (child) => Boolean(child) && within(child, folder);
  if (folder === path.parse(folder).root || holds(home) || holds(dataDir) || within(folder, dataDir)) return false;
  if (SYSTEM.some((system) => within(folder, system))) return false;
  if (workspaceRoot && within(folder, workspaceRoot)) return true;
  if (!(home && within(folder, home))) return true;
  // Under the home folder, hidden folders hold keys and settings, not projects; on macOS, Library also starts programs.
  const top = fold(path.relative(fold(home), fold(folder)));
  return !top.startsWith(".") && !(platform === "darwin" && top.split(path.sep)[0] === "library");
}

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;
export const safeRemoteName = (name) => NAME.test(name);
/** https, ssh (both spellings) or a folder of this machine: no other transport, nothing read as an option. */
export const safeRemoteUrl = (url) => typeof url === "string" && !/[\0\s]/.test(url) && (
  /^(https|ssh):\/\/(?!-)[^/]+\/?/.test(url) || /^([A-Za-z0-9_][\w.-]*@)?[A-Za-z0-9][\w.-]+:(?!:)/.test(url) && !url.includes("::") && !url.includes("://") || url.startsWith("/"));
export const safeSha = (value) => typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
// Git's own rules for a ref name, plus: never read as an option.
export const safeBranch = (value) => typeof value === "string" && !/^[-/]|\/$|\.$|\.lock(\/|$)|\.\.|\/\/|@\{|[\0-\x20~^:?*[\\\x7f]/.test(value) && value !== "@";
export const safeRef = (value) => safeBranch(value) && value.startsWith("refs/");

/** Throws when a repository record holds anything Git must not be given. */
export function checkRepository(repo, target) {
  const refuse = (what) => { throw new Error(`Refused: this backup names ${what} that is not allowed.`); };
  if (!safeRoot(repo.root, target)) refuse("a repository folder");
  for (const [name, url] of Object.entries(repo.remotes || {})) if (!safeRemoteName(name) || !safeRemoteUrl(url)) refuse(`a remote (${String(name).slice(0, 40)})`);
  for (const [ref, sha] of Object.entries(repo.refs || {})) if (!safeRef(ref) || !safeSha(sha)) refuse("a branch or tag");
  for (const tree of repo.worktrees || []) {
    if (!safeRoot(tree.path, target) || (tree.branch && !safeBranch(tree.branch)) || (tree.head && !safeSha(tree.head)) || (tree.wip && !safeSha(tree.wip))) refuse("a worktree");
  }
  if ((repo.stashes || []).some((sha) => !safeSha(sha))) refuse("a stash");
}
