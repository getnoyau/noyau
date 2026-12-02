// SPDX-License-Identifier: AGPL-3.0-only
// Journal des actions d'administration : une ligne JSON par action, jamais réécrit, lu depuis la fin.
import fs from "node:fs/promises";
import path from "node:path";

const MAX_READ = 2000;

export class AdminAudit {
  constructor({ file, now = () => Date.now() }) {
    this.file = file;
    this.now = now;
    this.queue = Promise.resolve();
  }

  record({ actorId, action, targetId = null, details = null }) {
    const entry = { at: new Date(this.now()).toISOString(), actorId, action, targetId, ...(details ? { details } : {}) };
    this.queue = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      await fs.appendFile(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    }).catch(() => {});
    return this.queue.then(() => entry);
  }

  async list({ limit = 200, targetId = null } = {}) {
    await this.queue;
    const raw = await fs.readFile(this.file, "utf8").catch(() => "");
    const entries = [];
    for (const line of raw.split("\n").slice(-MAX_READ - 1).reverse()) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (!targetId || entry.targetId === targetId || entry.actorId === targetId) entries.push(entry);
      } catch {}
      if (entries.length >= limit) break;
    }
    return entries;
  }
}
