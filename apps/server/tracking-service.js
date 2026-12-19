// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "./json-file.js";
import { normalizeFeatures, progressCounts, removeFeature, upsertFeature } from "./mission-progress.js";
import { currentMission, missionSteps, summarizeSteps } from "../../packages/shared/mission-steps.js";
import { acceptanceCriteria, normalizeSpec, transitionSpec } from "./spec-state.js";

// Tracking pages kept by the agents: one JSON per board in <dir>/<project>/<board>.json,
// local reports alongside in <board>.files/ (read-only on the interface side).
const COLUMNS = ["planned", "inProgress", "waiting", "done"];
const COLUMN_ALIASES = {
  planned: "planned", prevu: "planned", todo: "planned", plan: "planned",
  inprogress: "inProgress", progress: "inProgress", encours: "inProgress", doing: "inProgress", wip: "inProgress",
  waiting: "waiting", waitingfounder: "waiting", decision: "waiting", attente: "waiting", founder: "waiting",
  done: "done", fait: "done", termine: "done",
};
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const PROJECT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/;
const REPORT_FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.(html?|pdf|png|jpe?g|webp|gif)$/;
const REPORT_TYPES = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const MAX_ITEMS = 300;
const MAX_REPORTS = 100;
const MAX_KPIS = 12;
export const MAX_REPORT_BYTES = 10 * 1024 * 1024;

const text = (value, limit) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, limit) : "");
const longText = (value, limit) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit) : "");
const newId = () => crypto.randomBytes(3).toString("hex");

function httpsUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

export function columnId(value) {
  const key = String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  return COLUMN_ALIASES[key] || null;
}

function cleanDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function cleanItem(value, previous = {}) {
  const item = {
    id: previous.id || newId(),
    column: columnId(value.column ?? previous.column) || previous.column || "planned",
    title: value.title !== undefined ? text(value.title, 160) : previous.title,
    date: value.date !== undefined ? cleanDate(value.date) : previous.date || null,
    detail: value.detail !== undefined ? longText(value.detail, 2000) : previous.detail || "",
    link: value.link !== undefined ? httpsUrl(value.link) : previous.link || null,
    createdAt: previous.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (previous.decision) item.decision = previous.decision;
  if (!item.title) throw new Error("Title required.");
  return item;
}

function cleanKpis(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_KPIS)
    .map((kpi) => ({ label: text(kpi?.label, 60), value: text(kpi?.value, 40), note: text(kpi?.note, 160) }))
    .filter((kpi) => kpi.label);
}

function normalizeBoard(value, slug) {
  const board = value && typeof value === "object" ? value : {};
  return {
    id: slug,
    title: text(board.title, 100) || slug,
    objective: longText(board.objective, 1000),
    agentId: text(board.agentId, 80) || null,
    agentName: text(board.agentName, 80) || null,
    createdAt: cleanDate(board.createdAt) || new Date().toISOString(),
    updatedAt: cleanDate(board.updatedAt) || null,
    kpis: cleanKpis(board.kpis),
    items: (Array.isArray(board.items) ? board.items : []).filter((item) => item?.id && item?.title && COLUMNS.includes(item.column)).slice(0, MAX_ITEMS),
    reports: (Array.isArray(board.reports) ? board.reports : []).filter((report) => report?.id && report?.title && (report.url || report.file)).slice(0, MAX_REPORTS),
    features: normalizeFeatures(board.features),
    spec: normalizeSpec(board.spec),
  };
}

function boardSummary(board) {
  const counts = Object.fromEntries(COLUMNS.map((column) => [column, 0]));
  for (const item of board.items) counts[item.column] += 1;
  const progress = progressCounts(board.features);
  return { id: board.id, title: board.title, objective: board.objective, agentId: board.agentId, agentName: board.agentName, updatedAt: board.updatedAt, counts, reports: board.reports.length, kpis: board.kpis.slice(0, 4), progress: progress.total ? progress : null, spec: board.spec ? { status: board.spec.status, version: board.spec.version } : null };
}

export class TrackingService {
  constructor({ dir }) {
    this.dir = path.resolve(dir);
    this.locks = new Map();
    this.countCache = new Map();
    this.missionCache = new Map();
  }

  #projectDir(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) throw new Error("Invalid project.");
    return path.join(this.dir, projectId);
  }

  #file(projectId, slug) {
    if (!SLUG.test(String(slug || ""))) throw new Error("Invalid board ID (lowercase letters, digits, hyphens).");
    return path.join(this.#projectDir(projectId), `${slug}.json`);
  }

  filesDir(projectId, slug) {
    return this.#file(projectId, slug).replace(/\.json$/, ".files");
  }

  async #read(projectId, slug) {
    const raw = await fs.readFile(this.#file(projectId, slug), "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    return raw == null ? null : normalizeBoard(JSON.parse(raw), slug);
  }

  async #write(projectId, board) {
    const file = this.#file(projectId, board.id);
    await writeJsonAtomic(file, board, { dirMode: 0o700 });
    this.#forget(projectId);
    return board;
  }

  #forget(projectId) {
    this.countCache.delete(projectId);
    this.missionCache.delete(projectId);
  }

  // Writes serialized per board: two agents or CLIs in parallel do not overwrite each other.
  async #mutate(projectId, slug, change, { create = false } = {}) {
    const key = `${projectId}/${slug}`;
    const previous = this.locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    this.locks.set(key, previous.then(() => current));
    await previous;
    try {
      let board = await this.#read(projectId, slug);
      if (!board) {
        if (!create) throw new Error(`Board "${slug}" not found.`);
        board = normalizeBoard({}, slug);
      }
      const result = await change(board);
      board.updatedAt = new Date().toISOString();
      await this.#write(projectId, board);
      return result === undefined ? board : result;
    } finally {
      release();
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }

  async list(projectId) {
    const dir = this.#projectDir(projectId);
    const names = await fs.readdir(dir).catch(() => []);
    const boards = [];
    for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
      const slug = name.slice(0, -5);
      if (!SLUG.test(slug)) continue;
      const board = await this.#read(projectId, slug).catch(() => null);
      if (board) boards.push(board);
    }
    boards.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    const waiting = boards.flatMap((board) => board.items.filter((item) => item.column === "waiting").map((item) => ({ ...item, boardId: board.id, boardTitle: board.title, agentId: board.agentId, agentName: board.agentName })));
    waiting.sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
    const specs = boards.filter((board) => board.spec?.status === "pending").map((board) => ({ boardId: board.id, boardTitle: board.title, agentId: board.agentId, agentName: board.agentName, version: board.spec.version, submittedAt: board.spec.submittedAt }));
    return { boards: boards.map(boardSummary), waiting, specs };
  }

  // Boards and decisions waiting, per project, kept in memory until a board changes: the project list ships them with each card.
  async counts(projectId) {
    if (this.countCache.has(projectId)) return this.countCache.get(projectId);
    const { boards, waiting, specs } = await this.list(projectId);
    const counts = { boards: boards.length, waiting: waiting.length + specs.length };
    this.countCache.set(projectId, counts);
    return counts;
  }

  async get(projectId, slug) {
    const board = await this.#read(projectId, slug);
    if (!board) throw new Error(`Board "${slug}" not found.`);
    return board;
  }

  async set(projectId, slug, { title, objective, kpis, agentId, agentName } = {}) {
    return this.#mutate(projectId, slug, (board) => {
      if (title !== undefined) board.title = text(title, 100) || slug;
      if (objective !== undefined) board.objective = longText(objective, 1000);
      if (kpis !== undefined) board.kpis = cleanKpis(kpis);
      if (agentId) board.agentId = text(agentId, 80);
      if (agentName) board.agentName = text(agentName, 80);
    }, { create: true });
  }

  async setKpi(projectId, slug, { label, value, note, remove = false }) {
    const name = text(label, 60);
    if (!name) throw new Error("KPI label required.");
    return this.#mutate(projectId, slug, (board) => {
      const rest = board.kpis.filter((kpi) => kpi.label.toLowerCase() !== name.toLowerCase());
      const existing = board.kpis.find((kpi) => kpi.label.toLowerCase() === name.toLowerCase());
      if (remove) { board.kpis = rest; return; }
      const kpi = { label: existing?.label || name, value: text(value, 40), note: note !== undefined ? text(note, 160) : existing?.note || "" };
      board.kpis = existing ? board.kpis.map((entry) => (entry === existing ? kpi : entry)) : cleanKpis([...rest, kpi]);
    });
  }

  async addItem(projectId, slug, value, meta = {}) {
    return this.#mutate(projectId, slug, (board) => {
      if (board.items.length >= MAX_ITEMS) throw new Error(`Maximum ${MAX_ITEMS} items per board.`);
      if (!board.agentId && meta.agentId) { board.agentId = meta.agentId; board.agentName = meta.agentName || null; }
      const item = cleanItem(value);
      board.items.push(item);
      return item;
    }, { create: true });
  }

  #find(board, ref) {
    const key = String(ref || "").replace(/^#/, "").toLowerCase();
    const byId = board.items.find((item) => item.id === key);
    if (byId) return byId;
    const matches = board.items.filter((item) => item.title.toLowerCase().includes(key));
    if (matches.length === 1) return matches[0];
    throw new Error(matches.length ? `Multiple items match "${ref}": ${matches.map((item) => item.id).join(", ")}.` : `Item "${ref}" not found.`);
  }

  async updateItem(projectId, slug, ref, value) {
    return this.#mutate(projectId, slug, (board) => {
      const item = this.#find(board, ref);
      const next = cleanItem(value, item);
      if (next.column !== "waiting" && item.column === "waiting" && !value.keepDecision) delete next.decision;
      board.items = board.items.map((entry) => (entry === item ? next : entry));
      return next;
    });
  }

  async removeItem(projectId, slug, ref) {
    return this.#mutate(projectId, slug, (board) => {
      const item = this.#find(board, ref);
      board.items = board.items.filter((entry) => entry !== item);
      return item;
    });
  }

  // Founder Go / No: the decision stays visible on the item, which becomes "En cours" (go) or "Fait" (no).
  async decide(projectId, slug, ref, { decision, note, by }) {
    if (!["go", "no"].includes(decision)) throw new Error("Expected decision: go or no.");
    return this.#mutate(projectId, slug, (board) => {
      const item = this.#find(board, ref);
      if (item.column !== "waiting") throw new Error("This item is not awaiting a decision.");
      item.decision = { value: decision, note: longText(note, 500), by: text(by, 60) || null, at: new Date().toISOString() };
      item.column = decision === "go" ? "inProgress" : "done";
      item.updatedAt = item.decision.at;
      return { item, board: { id: board.id, title: board.title, agentId: board.agentId, agentName: board.agentName } };
    });
  }

  async setFeature(projectId, slug, ref, value = {}) {
    return this.#mutate(projectId, slug, (board) => {
      const { features, feature, created } = upsertFeature(board.features, ref, value);
      board.features = features;
      return { feature, created, progress: progressCounts(features) };
    });
  }

  async removeFeature(projectId, slug, ref) {
    return this.#mutate(projectId, slug, (board) => {
      const { features, feature } = removeFeature(board.features, ref);
      board.features = features;
      return feature;
    });
  }

  // Missions an agent owns in a project, by its stable id or any of its session ids.
  async progressOf(projectId, agentIds) {
    const ids = new Set((agentIds || []).filter(Boolean));
    if (!ids.size || !PROJECT_ID.test(String(projectId || ""))) return [];
    const names = await fs.readdir(this.#projectDir(projectId)).catch(() => []);
    const boards = [];
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const slug = name.slice(0, -5);
      if (!SLUG.test(slug)) continue;
      const board = await this.#read(projectId, slug).catch(() => null);
      if (board && ids.has(board.agentId) && (board.features.length || board.spec)) boards.push(board);
    }
    return boards.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }

  // Read for every session at every list refresh: the boards are read once, then again only after a change.
  #missions(projectId) {
    let missions = this.missionCache.get(projectId);
    if (!missions) {
      missions = this.#readMissions(projectId);
      this.missionCache.set(projectId, missions);
      missions.catch(() => { if (this.missionCache.get(projectId) === missions) this.missionCache.delete(projectId); });
    }
    return missions;
  }

  async #readMissions(projectId) {
    const names = await fs.readdir(this.#projectDir(projectId)).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error)));
    const slugs = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).filter((slug) => SLUG.test(slug));
    const boards = await Promise.all(slugs.map((slug) => this.#read(projectId, slug).catch(() => null)));
    return boards.filter((board) => board?.agentId).map((board) => ({
      agentId: board.agentId,
      mission: { projectId, boardId: board.id, title: board.title, updatedAt: board.updatedAt, ...summarizeSteps(missionSteps(board)) },
    }));
  }

  // The mission an agent is on now, by its stable id or its session id; null when it has none.
  async missionOf(projectId, agentIds) {
    if (!PROJECT_ID.test(String(projectId || ""))) return null;
    const missions = await this.#missions(projectId);
    return currentMission(missions.filter((entry) => agentIds.includes(entry.agentId)).map((entry) => entry.mission));
  }

  async submitSpec(projectId, slug, { text: specText, agentId, agentName, by } = {}) {
    return this.#mutate(projectId, slug, (board) => {
      if (!board.agentId && agentId) { board.agentId = text(agentId, 80); board.agentName = text(agentName, 80) || null; }
      board.spec = transitionSpec(board.spec, "submit", { text: specText, by: by || agentName });
      return board.spec;
    }, { create: true });
  }

  // Approve (with the founder's edits, if any) seeds the feature list from the acceptance criteria when it is empty.
  async decideSpec(projectId, slug, { decision, text: edited, note, by } = {}) {
    if (!["approve", "reject"].includes(decision)) throw new Error("Expected decision: approve or reject.");
    return this.#mutate(projectId, slug, (board) => {
      board.spec = transitionSpec(board.spec, decision, { text: edited, note, by });
      if (decision === "approve" && !board.features.length) {
        for (const criterion of acceptanceCriteria(board.spec.text)) board.features = upsertFeature(board.features, criterion, { title: criterion }).features;
      }
      return { spec: board.spec, board: { id: board.id, title: board.title, agentId: board.agentId, agentName: board.agentName } };
    });
  }

  async markSpecStarted(projectId, slug, { sessionId } = {}) {
    return this.#mutate(projectId, slug, (board) => {
      board.spec = transitionSpec(board.spec, "start", { sessionId });
      return board.spec;
    });
  }

  async addReport(projectId, slug, { title, url, date, fileName, content }) {
    const name = text(title, 160);
    if (!name) throw new Error("Report title required.");
    const link = url ? httpsUrl(url) : null;
    if (url && !link) throw new Error("Report link: https only.");
    if (!link && !content) throw new Error("Report: https link or file required.");
    let stored = null;
    if (content) {
      const base = path.basename(String(fileName || "")).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+/, "");
      if (!REPORT_FILE.test(base)) throw new Error("Report file: html, pdf, png, jpg, webp, or gif.");
      const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "base64");
      if (!buffer.length || buffer.length > MAX_REPORT_BYTES) throw new Error("Report file empty or too large (10 MB max).");
      stored = `${newId()}-${base}`;
      const dir = this.filesDir(projectId, slug);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(dir, stored), buffer, { mode: 0o600 });
    }
    return this.#mutate(projectId, slug, (board) => {
      if (board.reports.length >= MAX_REPORTS) board.reports = board.reports.slice(-(MAX_REPORTS - 1));
      const report = { id: newId(), title: name, url: link, file: stored, date: cleanDate(date) || new Date().toISOString() };
      board.reports.push(report);
      return report;
    }, { create: true });
  }

  async removeReport(projectId, slug, reportId) {
    const removed = await this.#mutate(projectId, slug, (board) => {
      const report = board.reports.find((entry) => entry.id === reportId);
      if (!report) throw new Error("Report not found.");
      board.reports = board.reports.filter((entry) => entry !== report);
      return report;
    });
    if (removed.file) await fs.rm(path.join(this.filesDir(projectId, slug), removed.file), { force: true });
    return removed;
  }

  async remove(projectId, slug) {
    await this.get(projectId, slug);
    await fs.rm(this.#file(projectId, slug), { force: true });
    this.#forget(projectId);
    await fs.rm(this.filesDir(projectId, slug), { recursive: true, force: true });
  }

  async reportFile(projectId, slug, name) {
    if (!REPORT_FILE.test(String(name || ""))) throw new Error("File not found.");
    const file = path.join(this.filesDir(projectId, slug), name);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) throw new Error("File not found.");
    return { file, type: REPORT_TYPES[name.split(".").pop().toLowerCase()] };
  }
}
