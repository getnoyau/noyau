// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import os from "node:os";
import path from "node:path";
import { listPlainFiles } from "./safe-file.js";
import { accountOverlay } from "./sandbox.js";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const ACCOUNT_FOLDER = /^claude-[a-f0-9]{24}$/;
const ANTIGRAVITY_LOGS = ["transcript.jsonl", "transcript_full.jsonl"];
const claudeSlug = (cwd) => path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, "-");

/**
 * The folders an agent's own conversations may be in, the only ones Noyau empties for it: a sandboxed member's home and
 * account copies, an isolated agent's mounted folders, or this machine's engine folders for the owner's other agents.
 * @param {{ isSandboxed: (profileId: string) => boolean, memberFolders: (profileId: string) => { home: string, accounts: string }, claudeAccountsRoot: string, home?: string }} options
 */
export function createHistoryFolders({ isSandboxed, memberFolders, claudeAccountsRoot, home = os.homedir() }) {
  /** @param {any} entry */
  return (entry) => {
    const { profileId } = entry;
    if (profileId && isSandboxed(profileId)) {
      const member = memberFolders(profileId);
      const account = entry.codexAccountId ? [path.join(accountOverlay(member.accounts, String(entry.codexAccountId)), "sessions")] : [];
      return {
        roots: [member.home, member.accounts],
        codex: [path.join(member.home, ".codex", "sessions"), ...account],
        antigravity: path.join(member.home, ".gemini", "antigravity-cli", "brain"),
      };
    }
    const accountIds = [entry.claudeAccountId, ...String(entry.transcriptPath || "").split(path.sep)].filter((id) => ACCOUNT_FOLDER.test(String(id || "")));
    let claude = [path.join(home, ".claude", "projects"), ...accountIds.map((id) => path.join(claudeAccountsRoot, id, "projects"))];
    let codex = path.join(home, ".codex", "sessions");
    if (entry.isolated) {
      claude = entry.cwd ? claude.map((dir) => path.join(dir, claudeSlug(entry.cwd))) : [];
      codex = path.join(codex, "isolated", String(entry.agentId || entry.id).replace(/[^\w-]/g, "_"));
    }
    const antigravity = path.join(home, ".gemini", "antigravity-cli", "brain");
    return { roots: [...claude, codex, antigravity], codex: [codex], antigravity };
  };
}

export const claudeFiles = (entry) => (String(entry.transcriptPath || "").endsWith(".jsonl") ? [entry.transcriptPath] : []);

export async function codexFiles({ threadId }, folders) {
  if (!THREAD_ID.test(String(threadId || ""))) return [];
  const found = await Promise.all(folders.codex.map((dir) => listPlainFiles(dir, (name) => name.endsWith(`${threadId}.jsonl`))));
  return found.flat();
}

export function antigravityFiles({ conversationId }, folders) {
  if (!THREAD_ID.test(String(conversationId || ""))) return [];
  return ANTIGRAVITY_LOGS.map((name) => path.join(folders.antigravity, conversationId, ".system_generated", "logs", name));
}
