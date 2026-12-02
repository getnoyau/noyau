// SPDX-License-Identifier: AGPL-3.0-only
import { permissionModeOf } from "../shared/permission-modes.js";
import fs from "node:fs/promises";
import path from "node:path";

const ARCHIVED_SETTINGS = ["description", "model", "engineEffort", "autonomy", "restrictions", "claudeAccountId", "autoClaudeSwitch", "missionParent"];

export class AgentArchiveService {
  constructor({ file = null, maxEntries = 100 } = {}) {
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
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw);
      this.cache = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  async write(archives) {
    this.cache = archives;
    if (!this.file) return;
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp-${Date.now()}`;
      await fs.writeFile(temporary, JSON.stringify(archives, null, 2), "utf8");
      await fs.rename(temporary, this.file);
    } catch (error) {
      console.error(`AgentArchiveService write error: ${error.message}`);
    }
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

  async archive(id, entry = {}, { reason = "closed" } = {}) {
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
        // Réglages repris tels quels à la restauration: sans eux l'agent revient sans compte, modèle ni autonomie.
        settings: Object.fromEntries(ARCHIVED_SETTINGS.filter((key) => entry[key] !== undefined && entry[key] !== null).map((key) => [key, entry[key]])),
        createdAt: entry.createdAt || null,
        archivedAt: new Date().toISOString(),
        reason,
      };
      const next = [archivedItem, ...filtered].slice(0, this.maxEntries);
      await this.write(next);
      return archivedItem;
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
    if (!tmux) throw new Error("TmuxController requis pour la restauration.");
    return this.enqueue(async () => {
      const archives = await this.read();
      const index = archives.findIndex((item) => item.id === id);
      if (index === -1) throw new Error("Agent archivé introuvable.");
      const archived = archives[index];
      if (profileId && archived.profileId !== profileId) {
        throw new Error("Accès non autorisé à cet agent archivé.");
      }
      authorize?.(archived);

      // Compressed transcripts are restored first: the engine resumes from the plain file.
      await this.beforeRestore?.(archived).catch((error) => console.warn(`[archives] transcript restore: ${error.message}`));
      const settings = archived.settings || {};
      // Une boucle autonome reprend en pause: le fondateur choisit quand elle repart.
      const autonomy = settings.autonomy?.enabled ? { ...settings.autonomy, paused: true, pausedAt: new Date().toISOString() } : settings.autonomy;
      const session = await tmux.create({
        description: settings.description ?? null,
        model: settings.model ?? null,
        autonomy: autonomy || null,
        restrictions: settings.restrictions,
        claudeAccountId: settings.claudeAccountId,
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
        agentSessionId: archived.agentSessionId,
        transcriptPath: archived.transcriptPath,
      });

      const extra = Object.fromEntries(["engineEffort", "autoClaudeSwitch"].filter((key) => settings[key] !== undefined).map((key) => [key, settings[key]]));
      if (Object.keys(extra).length && tmux.store?.get(session.id)) await tmux.store.set(session.id, { ...tmux.store.get(session.id), ...extra });
      const next = archives.filter((item) => item.id !== id);
      await this.write(next);
      return session;
    });
  }
}
