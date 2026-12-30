// SPDX-License-Identifier: AGPL-3.0-only
import { permissionModeOf } from "../../packages/shared/permission-modes.js";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { logEvent, swallow } from "./observability.js";

const ARCHIVED_SETTINGS = ["description", "model", "engineEffort", "autonomy", "restrictions", "claudeAccountId", "autoClaudeSwitch", "missionParent", "core", "corePersonal",
  "customCommand", "codexAccountId", "engineAccountId", "conversationId", "isolationRequired", "permissionPreset", "pinnedMessages", "screenControl", "screenPaused", "creatorId",
  "outsideInput", "sharing", "worktree", "team", "autoSettle"];
// Settings tmux.create does not take: written back on the restored agent.
const REAPPLIED_SETTINGS = ["engineEffort", "autoClaudeSwitch", "conversationId", "pinnedMessages", "outsideInput", "sharing", "worktree", "team", "autoSettle"];

// Something to lose if the archive goes: a displayed copy of the history, or the way back to the engine's own conversation.
export function hasConversation(item) {
  return Boolean(item.hasHistory || item.threadId || item.agentSessionId || item.transcriptPath || item.settings?.conversationId);
}

// What a screen is told: whether there is a conversation, never where it is.
export function archiveView(item) {
  const { threadId, agentSessionId, transcriptPath, settings, hasHistory, ...shown } = item;
  return { ...shown, hasConversation: hasConversation(item) };
}

export class AgentArchiveService {
  // histories: the store that holds the displayed conversations (SessionsStore); each archive keeps its copy there.
  constructor({ file = null, maxEntries = 100, histories = null } = {}) {
    this.histories = histories;
    histories?.followRemovals?.((id, entry) => { this.notePause(id, entry.screenPaused || null).catch(swallow("archives.pause")); });
    this.file = file ? path.resolve(file) : null;
    this.maxEntries = maxEntries;
    this.queue = Promise.resolve();
    this.cache = null;
  }

  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async read() {
    if (this.cache) return this.cache;
    if (!this.file) {
      this.cache = [];
      return this.cache;
    }
    // Only a missing file means no archives: any other failure must reach the caller, or the next one would erase them all.
    const parsed = await readJsonFile(this.file, []);
    this.cache = Array.isArray(parsed) ? parsed : [];
    return this.cache;
  }

  // A failed write reaches the caller: an agent is only closed once its archive is on disk.
  // The history of an archive that leaves the list is deleted only once the list without it is written.
  async write(archives) {
    const kept = new Set(archives.map((item) => item.id));
    const gone = (this.cache || []).filter((item) => item.hasHistory && !kept.has(item.id));
    if (this.file) await writeJsonAtomic(this.file, archives, { newline: false, mode: 0o644 });
    this.cache = archives;
    for (const item of gone) await this.histories?.dropArchivedHistory(item.id).catch(swallow("archives.history"));
  }

  // Each account keeps its own latest archives: one that closes many agents never pushes out another's.
  trim(archives, profileId) {
    const own = archives.filter((item) => (item.profileId || null) === profileId).sort((a, b) => (b.archivedAt || "").localeCompare(a.archivedAt || ""));
    const excess = own.length - this.maxEntries;
    if (excess <= 0) return archives;
    // Only the oldest without a conversation go by themselves, never the one just archived. An archive with one is deleted
    // by a person, who is asked: the list may then pass the limit.
    const dropped = new Set(own.slice(1).filter((item) => !hasConversation(item)).slice(-excess));
    if (!dropped.size) return archives;
    logEvent("info", "agent_archives_trimmed", { profileId, dropped: dropped.size, kept: this.maxEntries });
    return archives.filter((item) => !dropped.has(item));
  }

  async list({ profileId = null } = {}) {
    return this.enqueue(async () => {
      const archives = await this.read();
      return archives
        .filter((entry) => !profileId || entry.profileId === profileId)
        .sort((a, b) => (b.archivedAt || "").localeCompare(a.archivedAt || ""));
    });
  }

  async get(id) {
    return this.enqueue(async () => {
      const archives = await this.read();
      return archives.find((entry) => entry.id === id) || null;
    });
  }

  // inactiveDays, closedBy: shown with the reason in the archived list.
  async archive(id, entry = {}, { reason = "closed", inactiveDays = null, closedBy = null } = {}) {
    if (!id || typeof entry !== "object") return null;
    return this.enqueue(async () => {
      const archives = await this.read();
      const filtered = archives.filter((item) => item.id !== id);
      const archivedItem = {
        id,
        agentId: entry.agentId || null,
        agentAliases: entry.agentAliases || [],
        name: entry.name || entry.assistant || id,
        assistant: entry.assistant || "shell",
        cwd: entry.cwd || null,
        projectId: entry.projectId || null,
        profileId: entry.profileId || null,
        shared: Boolean(entry.shared),
        favorite: Boolean(entry.favorite),
        projectLogo: Boolean(entry.projectLogo),
        yolo: Boolean(entry.yolo),
        permissionMode: permissionModeOf(entry),
        threadId: entry.threadId || null,
        agentSessionId: entry.agentSessionId || null,
        transcriptPath: entry.transcriptPath || null,
        isolated: Boolean(entry.isolated),
        // Settings restored as is: without them the agent comes back with no account, model or autonomy.
        settings: Object.fromEntries(ARCHIVED_SETTINGS.filter((key) => entry[key] !== undefined && entry[key] !== null).map((key) => [key, entry[key]])),
        createdAt: entry.createdAt || null,
        // An archive redone after a failed close keeps what the first one saved.
        hasHistory: Boolean(await this.histories?.archiveHistory(id, entry)) || Boolean(archives.find((item) => item.id === id)?.hasHistory),
        archivedAt: new Date().toISOString(),
        reason,
        ...(inactiveDays ? { inactiveDays } : {}),
        ...(closedBy ? { closedBy } : {}),
      };
      const next = this.trim([archivedItem, ...filtered], archivedItem.profileId);
      await this.write(next);
      return archivedItem;
    });
  }

  // The record is going: the pause it had at that very moment is the one the archive keeps.
  async notePause(id, paused) {
    return this.enqueue(async () => {
      const archives = await this.read();
      const item = archives.find((entry) => entry.id === id);
      if (!item || JSON.stringify(item.settings?.screenPaused || null) === JSON.stringify(paused)) return;
      const { screenPaused: _previous, ...settings } = item.settings || {};
      item.settings = paused ? { ...settings, screenPaused: paused } : settings;
      await this.write(archives);
    });
  }

  async remove(id) {
    return this.enqueue(async () => {
      const archives = await this.read();
      const next = archives.filter((item) => item.id !== id);
      if (next.length !== archives.length) {
        await this.write(next);
        return true;
      }
      return false;
    });
  }

  // authorize(archived) throws when the requester may no longer launch it (folder or project access withdrawn since archiving).
  async restore(id, { tmux, profileId = null, authorize = null } = {}) {
    if (!tmux) throw new Error("TmuxController is required for restoration.");
    return this.enqueue(async () => {
      const archives = await this.read();
      const index = archives.findIndex((item) => item.id === id);
      if (index === -1) throw new Error("Archived agent not found.");
      const archived = archives[index];
      if (profileId && archived.profileId !== profileId) {
        throw new Error("Unauthorized access to this archived agent.");
      }
      authorize?.(archived);
      // Read first: a history that cannot be read stops the restore, the archive untouched.
      const history = archived.hasHistory && this.histories ? await this.histories.archivedHistory(id) : [];

      // Compressed transcripts are restored first: the engine resumes from the plain file.
      await this.beforeRestore?.(archived);
      const settings = archived.settings || {};
      // An autonomous loop resumes paused: the founder chooses when it restarts.
      const autonomy = settings.autonomy?.enabled ? { ...settings.autonomy, paused: true, pausedAt: new Date().toISOString() } : settings.autonomy;
      const session = await tmux.create({
        keepIfCliMissing: true,
        description: settings.description ?? null,
        model: settings.model ?? null,
        autonomy: autonomy || null,
        restrictions: settings.restrictions,
        claudeAccountId: settings.claudeAccountId,
        codexAccountId: settings.codexAccountId,
        engineAccountId: settings.engineAccountId,
        customCommand: settings.customCommand ?? null,
        isolationRequired: settings.isolationRequired,
        permissionPreset: settings.permissionPreset,
        // Turned off or paused by the person: still so once restored. A permission given is not restored from here.
        screenControl: settings.screenControl === false ? false : undefined,
        screenPaused: settings.screenPaused || null,
        creatorId: settings.creatorId || null,
        missionParent: settings.missionParent ?? null,
        agentId: archived.agentId,
        agentAliases: [...(archived.agentAliases || []), archived.id],
        name: archived.name,
        assistant: archived.assistant,
        cwd: archived.cwd,
        yolo: archived.yolo,
        permissionMode: archived.permissionMode || null,
        projectLogo: archived.projectLogo,
        projectId: archived.projectId,
        profileId: profileId || archived.profileId,
        shared: archived.shared,
        favorite: archived.favorite,
        threadId: archived.threadId,
        // Antigravity resumes by conversation id.
        agentSessionId: archived.agentSessionId || (archived.assistant === "antigravity" ? settings.conversationId : null) || null,
        transcriptPath: archived.transcriptPath,
      });

      const extra = Object.fromEntries(REAPPLIED_SETTINGS.filter((key) => settings[key] !== undefined).map((key) => [key, settings[key]]));
      // A restored core agent takes its place back at the top, unless another one replaced it meanwhile.
      const replaced = Object.values(tmux.store?.all?.() || {}).some((other) => other.core && Boolean(other.corePersonal) === Boolean(settings.corePersonal) && (!settings.corePersonal || other.profileId === archived.profileId));
      if (settings.core && !replaced) Object.assign(extra, { core: true, corePersonal: Boolean(settings.corePersonal) || undefined, autoRestore: true });
      if (history.length) extra.conversationHistory = history;
      if (Object.keys(extra).length && tmux.store?.get(session.id)) await tmux.store.set(session.id, { ...tmux.store.get(session.id), ...extra });
      // The agent is back: an archive left behind by a failed write must not be reported as a failed restore.
      await this.write(archives.filter((item) => item.id !== id)).catch(swallow("archives.restored"));
      return session;
    });
  }
}
