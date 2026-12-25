// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import fs from "node:fs/promises";
import path from "node:path";
import { realInside } from "./real-path.js";
import { accountOverlay } from "./sandbox.js";

// Conversation folder of each engine: inside an account's folder, or under the HOME when no account is chosen.
const ENGINE_FOLDERS = {
  claude: { home: ".claude/projects", account: "projects" },
  codex: { home: ".codex/sessions", account: "sessions" },
  antigravity: { home: ".gemini/antigravity-cli", account: null },
};

/**
 * A member's agents run in a sandbox with their own HOME and private account copies: their conversations are there,
 * never in the owner's folders. Returns null for an agent that is not sandboxed.
 * @param {{ applies: (profileId: string) => boolean, homeFor: (profileId: string) => string, accountsFor: (profileId: string) => string }} options
 */
export function createMemberRoot({ applies, homeFor, accountsFor }) {
  /** @param {"claude" | "codex" | "antigravity"} engine @param {any} entry */
  return (engine, entry) => {
    const profileId = entry?.profileId;
    if (!profileId || !applies(profileId)) return null;
    const folder = ENGINE_FOLDERS[engine];
    const accountId = engine === "claude" ? entry.claudeAccountId : engine === "codex" ? entry.codexAccountId : null;
    if (accountId && folder.account) {
      const boundary = accountOverlay(accountsFor(profileId), String(accountId));
      return { root: path.join(boundary, folder.account), boundary };
    }
    const boundary = homeFor(profileId);
    return { root: path.join(boundary, folder.home), boundary };
  };
}

/**
 * The member writes in that folder: a link planted there must not make the server read another file.
 * @param {string | null} file
 * @param {{ boundary: string } | null | undefined} member
 */
export async function readableTranscript(file, member) {
  if (!file) return false;
  if (!member) return fs.stat(file).then(() => true, () => false);
  return realInside(file, member.boundary) && fs.stat(file).then((stat) => stat.isFile(), () => false);
}
