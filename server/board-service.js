// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const COLUMN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BUILTIN = [
  { id: "todo", name: "À faire", kind: "todo", enabled: true },
  { id: "doing", name: "En cours", kind: "doing", enabled: true },
  { id: "review", name: "À valider", kind: "review", enabled: true },
  { id: "done", name: "Terminé", kind: "done", enabled: true },
];

function cleanName(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}

const DOING_NAME = /^(?:en cours|in progress|doing|wip|en chantier)$/i;
export const TASK_MODES = ["kanban", "tickets"];
export const AUTO_CLOSE = ["merged", "off"];
const DEFAULT_STALE_DAYS = 14;

function normalize(columns) {
  const seen = new Set();
  const list = [];
  const stored = Array.isArray(columns) ? columns : [];
  // A board that already has its own "En cours" zone keeps it (and its tasks) as the in-progress column.
  const adopted = stored.some((column) => column?.id === "doing") ? null : stored.find((column) => column && column.id !== "doing" && !BUILTIN.some((item) => item.id === column.id) && DOING_NAME.test(cleanName(column.name)));
  for (const column of stored) {
    if (!column || !COLUMN_ID.test(String(column.id || "")) || seen.has(column.id)) continue;
    const builtin = BUILTIN.find((item) => item.id === column.id);
    seen.add(column.id);
    if (adopted && column.id === adopted.id) {
      seen.add("doing");
      list.push({ id: column.id, name: cleanName(column.name), kind: "doing", enabled: column.enabled !== false });
      continue;
    }
    let name = cleanName(column.name) || builtin?.name || "Colonne";
    if (column.id === "review" && (name === "À tester / valider" || name === "À tester")) {
      name = "À valider";
    }
    const enabled = column.enabled !== false;
    list.push({
      id: column.id,
      name,
      kind: builtin ? builtin.kind : "custom",
      enabled: ["todo", "done"].includes(column.id) ? true : enabled,
    });
  }
  if (adopted) seen.add("doing");
  // Les trois colonnes de base restent presentes: aucun to-do ne peut se retrouver sans zone.
  for (const builtin of BUILTIN) {
    if (seen.has(builtin.id)) continue;
    const doneIndex = list.findIndex((column) => column.id === "done");
    const todoIndex = list.findIndex((column) => column.id === "todo");
    if (builtin.id === "doing" && todoIndex !== -1) list.splice(todoIndex + 1, 0, { ...builtin, enabled: true });
    else if (builtin.id === "done" || doneIndex === -1) list.push({ ...builtin, enabled: true });
    else list.splice(doneIndex, 0, { ...builtin, enabled: true });
  }
  return list;
}

export class BoardService {
  constructor({ file = null } = {}) {
    this.file = file ? path.resolve(file) : null;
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
      this.cache = {};
      return this.cache;
    }
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  async write(boards) {
    this.cache = boards;
    if (!this.file) return;
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp-${Date.now()}`;
      await fs.writeFile(temporary, JSON.stringify(boards, null, 2), "utf8");
      await fs.rename(temporary, this.file);
    } catch (error) {
      console.error(`BoardService write error: ${error.message}`);
    }
  }

  // Un tableau peut avoir ete stocke en simple liste de colonnes: on lit les deux formes.
  entry(boards, profileId) {
    const stored = boards[profileId];
    const columns = normalize(Array.isArray(stored) ? stored : stored?.columns);
    // La relecture tourne sur le modele local: aucun quota consomme, donc active par defaut.
    const correction = Array.isArray(stored) ? true : stored?.correction !== false;
    const days = Number(stored?.staleDays);
    return {
      columns,
      correction,
      defaultTaskMode: TASK_MODES.includes(stored?.defaultTaskMode) ? stored.defaultTaskMode : "kanban",
      staleDays: Number.isInteger(days) && days >= 0 && days <= 365 ? days : DEFAULT_STALE_DAYS,
      autoClose: AUTO_CLOSE.includes(stored?.autoClose) ? stored.autoClose : "merged",
    };
  }

  // Task preferences of one profile: default mode for its projects, days before a task reads as inactive (0 = never), auto-close rule.
  async setOptions(profileId, changes = {}) {
    return this.enqueue(async () => {
      const boards = await this.read();
      const next = { ...this.entry(boards, profileId) };
      if (changes.defaultTaskMode !== undefined) {
        if (!TASK_MODES.includes(changes.defaultTaskMode)) throw new Error("Style de tâches inconnu.");
        next.defaultTaskMode = changes.defaultTaskMode;
      }
      if (changes.staleDays !== undefined) {
        const days = Number(changes.staleDays);
        if (!Number.isInteger(days) || days < 0 || days > 365) throw new Error("Délai d'inactivité invalide (0 à 365 jours).");
        next.staleDays = days;
      }
      if (changes.autoClose !== undefined) {
        if (!AUTO_CLOSE.includes(changes.autoClose)) throw new Error("Règle de clôture inconnue.");
        next.autoClose = changes.autoClose;
      }
      await this.write({ ...boards, [profileId]: next });
      return next;
    });
  }

  async columns(profileId) {
    return this.enqueue(async () => this.entry(await this.read(), profileId).columns);
  }

  async settings(profileId) {
    return this.enqueue(async () => this.entry(await this.read(), profileId));
  }

  async setCorrection(profileId, correction) {
    return this.enqueue(async () => {
      const boards = await this.read();
      const current = this.entry(boards, profileId);
      const next = { ...current, correction: Boolean(correction) };
      await this.write({ ...boards, [profileId]: next });
      return next;
    });
  }

  async save(profileId, columns) {
    const list = normalize(columns);
    const boards = await this.read();
    const current = this.entry(boards, profileId);
    await this.write({ ...boards, [profileId]: { ...current, columns: list } });
    return list;
  }

  async add(profileId, name) {
    return this.enqueue(async () => {
      const label = cleanName(name);
      if (!label) throw new Error("Nom de zone requis.");
      const current = this.entry(await this.read(), profileId).columns;
      if (current.length >= 12) throw new Error("Maximum 12 zones.");
      const column = { id: `col-${crypto.randomBytes(4).toString("hex")}`, name: label, kind: "custom" };
      // La nouvelle zone se pose avant « Terminé » pour garder la colonne finale a droite.
      const doneIndex = current.findIndex((item) => item.id === "done");
      const next = [...current];
      next.splice(doneIndex === -1 ? next.length : doneIndex, 0, column);
      return { columns: await this.save(profileId, next), column };
    });
  }

  async update(profileId, id, changes = {}) {
    return this.enqueue(async () => {
      const current = this.entry(await this.read(), profileId).columns;
      if (!current.some((column) => column.id === id)) throw new Error("Zone introuvable.");
      const updated = current.map((column) => {
        if (column.id !== id) return column;
        const next = { ...column };
        if (changes.name !== undefined) {
          const label = cleanName(changes.name);
          if (label) next.name = label;
        }
        if (changes.enabled !== undefined) {
          if (!["todo", "done"].includes(column.id)) {
            next.enabled = Boolean(changes.enabled);
          }
        }
        return next;
      });
      return this.save(profileId, updated);
    });
  }

  async rename(profileId, id, name) {
    return this.update(profileId, id, { name });
  }

  async remove(profileId, id) {
    return this.enqueue(async () => {
      if (BUILTIN.some((column) => column.id === id)) throw new Error("Zone de base non supprimable.");
      const current = this.entry(await this.read(), profileId).columns;
      if (!current.some((column) => column.id === id)) throw new Error("Zone introuvable.");
      return this.save(profileId, current.filter((column) => column.id !== id));
    });
  }

  async reorder(profileId, ids) {
    return this.enqueue(async () => {
      const current = this.entry(await this.read(), profileId).columns;
      const byId = new Map(current.map((column) => [column.id, column]));
      const ordered = (Array.isArray(ids) ? ids : []).map((id) => byId.get(id)).filter(Boolean);
      for (const column of current) if (!ordered.some((item) => item.id === column.id)) ordered.push(column);
      return this.save(profileId, ordered);
    });
  }
}

export const BUILTIN_COLUMNS = BUILTIN;

// Status id of the in-progress zone (the built-in one, or a user's own "En cours" zone it replaced); null when hidden.
export function doingStatus(columns) {
  const column = (columns || []).find((item) => item.kind === "doing");
  return column && column.enabled !== false ? column.id : null;
}

// Null when the founder hid "À valider": the lifecycle then leaves the status alone rather than closing anything.
export function reviewStatus(columns) {
  return (columns || []).find((item) => item.id === "review")?.enabled === false ? null : "review";
}

export const taskStatuses = (settings) => ({ doing: doingStatus(settings?.columns), review: reviewStatus(settings?.columns) });
