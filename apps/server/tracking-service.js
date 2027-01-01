// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "./json-file.js";
import { answerFeature, closeFeature, normalizeFeatures, progressCounts, removeFeature, upsertFeature } from "./mission-progress.js";
import { currentMission, missionSteps, summarizeSteps } from "../../packages/shared/mission-steps.js";

// Boards kept by the agents: one JSON per board in <dir>/<project>/<board>.json, report files alongside in <board>.files/.
// The Missions view reads the steps, the project Reports tab reads the KPIs and reports.
// Older boards also hold a spec, decisions and step details: nothing reads them any more, every write keeps them as they are.
const COLUMNS = ["planned", "inProgress", "waiting", "done"];
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const PROJECT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/;
const REPORT_FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.(html?|pdf|png|jpe?g|webp|gif)$/;
const REPORT_TYPES = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const MAX_ITEMS = 300;
const MAX_REPORTS = 100;
const MAX_KPIS = 40;
const SUMMARY_KPIS = 4;
const MAX_HISTORY = 60;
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

function cleanDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

const cleanHistory = (list) => (Array.isArray(list) ? list : []).map((point) => ({ value: text(point?.value, 40), at: cleanDate(point?.at) })).filter((point) => point.at).slice(-MAX_HISTORY);

// updatedAt is the last time an agent confirmed the figure; KPIs written before it existed have no date, history or trend.
function cleanKpis(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_KPIS)
    .map((kpi) => ({
      label: text(kpi?.label, 60), value: text(kpi?.value, 40), note: text(kpi?.note, 160),
      ...(kpi?.updatedAt ? { updatedAt: cleanDate(kpi.updatedAt) } : {}),
      ...(kpi?.changedAt ? { previous: text(kpi.previous, 40), changedAt: cleanDate(kpi.changedAt) } : {}),
      ...(kpi?.history ? { history: cleanHistory(kpi.history) } : {}),
    }))
    .filter((kpi) => kpi.label);
}

// The history only serves the detail of a figure in the Reports tab: agents read the current values.
const withoutHistory = (kpis) => kpis.map(({ history, ...kpi }) => kpi);

function normalizeBoard(value, slug) {
  const board = value && typeof value === "object" ? value : {};
  return {
    ...board,
    id: slug,
    title: text(board.title, 100) || slug,
    objective: longText(board.objective, 1000),
    agentId: text(board.agentId, 80) || null,
    agentName: text(board.agentName, 80) || null,
    createdAt: cleanDate(board.createdAt) || new Date().toISOString(),
    updatedAt: cleanDate(board.updatedAt) || null,
    dismissedAt: cleanDate(board.dismissedAt) || null,
    kpis: cleanKpis(board.kpis),
    items: (Array.isArray(board.items) ? board.items : []).filter((item) => item?.id && item?.title && COLUMNS.includes(item.column)).slice(0, MAX_ITEMS),
    reports: (Array.isArray(board.reports) ? board.reports : []).filter((report) => report?.id && report?.title && (report.url || report.file)).slice(0, MAX_REPORTS),
    features: normalizeFeatures(board.features),
  };
}

// What readers get: the fields in use, not the older ones kept on disk.
function boardView({ id, title, objective, agentId, agentName, createdAt, updatedAt, kpis, reports, items, features }) {
  return { id, title, objective, agentId, agentName, createdAt, updatedAt, kpis: withoutHistory(kpis), reports, items, features };
}

function boardSummary(board) {
  const { id, title, objective, agentId, agentName, updatedAt } = board;
  return { id, title, objective, agentId, agentName, updatedAt, kpis: withoutHistory(board.kpis.slice(0, SUMMARY_KPIS)), reports: board.reports.length, ...summarizeSteps(missionSteps(board)) };
}

// What the Missions view shows per feature: its step, and the question waiting for the founder.
function featureCards(board) {
  const asked = board.watch?.stalled || {};
  return board.features.filter((feature, index) => index < 30 || (feature.question?.text && feature.status !== "done")).map(({ id, title, status, question, answer }) => ({ id, title, status, ...(question?.text ? { question: { text: question.text, choices: question.choices || [] } } : {}), ...(answer ? { answer: answer.text } : {}), ...(asked[id] ? { stalled: true } : {}) }));
}

function claim(board, { agentId, agentName } = {}) {
  if (board.agentId || !agentId) return;
  board.agentId = text(agentId, 80);
  board.agentName = text(agentName, 80) || null;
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
    this.countCache.delete(projectId);
    this.missionCache.delete(projectId);
    return board;
  }

  // Writes serialized per board: two agents or CLIs in parallel do not overwrite each other.
  async #mutate(projectId, slug, change, { create = false, touch = true } = {}) {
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
      if (touch) board.updatedAt = new Date().toISOString();
      await this.#write(projectId, board);
      return result === undefined ? boardView(board) : result;
    } finally {
      release();
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }

  async #readAll(projectId) {
    const names = await fs.readdir(this.#projectDir(projectId)).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error)));
    const slugs = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).filter((slug) => SLUG.test(slug));
    const boards = await Promise.all(slugs.map((slug) => this.#read(projectId, slug).catch(() => null)));
    return boards.filter(Boolean).sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }

  async list(projectId) {
    return { boards: (await this.#readAll(projectId)).map(boardSummary) };
  }

  // Every tracked figure and report of the project, by board; boards that hold only mission steps stay out.
  async reports(projectId) {
    const boards = (await this.#readAll(projectId)).filter((board) => board.kpis.length || board.reports.length);
    return { boards: boards.map(({ id, title, agentId, agentName, updatedAt, kpis, reports }) => ({ id, title, agentId, agentName, updatedAt, kpis, reports })) };
  }

  // Kept in memory until a board changes: the project list ships them, so the Reports tab is there from the first paint.
  async counts(projectId) {
    if (this.countCache.has(projectId)) return this.countCache.get(projectId);
    const { boards } = await this.reports(projectId);
    const dates = boards.flatMap((board) => board.reports.map((report) => report.date)).sort((a, b) => Date.parse(b) - Date.parse(a));
    const counts = { kpis: boards.reduce((sum, board) => sum + board.kpis.length, 0), reports: dates.length, latestReportAt: dates[0] || null };
    this.countCache.set(projectId, counts);
    return counts;
  }

  async get(projectId, slug) {
    const board = await this.#read(projectId, slug);
    if (!board) throw new Error(`Board "${slug}" not found.`);
    return boardView(board);
  }

  async set(projectId, slug, { title, objective, agentId, agentName } = {}) {
    return this.#mutate(projectId, slug, (board) => {
      if (title !== undefined) board.title = text(title, 100) || slug;
      if (objective !== undefined) board.objective = longText(objective, 1000);
      if (agentId) board.agentId = text(agentId, 80);
      if (agentName) board.agentName = text(agentName, 80);
    }, { create: true });
  }

  async setKpi(projectId, slug, { label, value, note, remove = false }, meta = {}) {
    const name = text(label, 60);
    if (!name) throw new Error("KPI label required.");
    return this.#mutate(projectId, slug, (board) => {
      const existing = board.kpis.find((kpi) => kpi.label.toLowerCase() === name.toLowerCase());
      if (remove) { board.kpis = board.kpis.filter((kpi) => kpi !== existing); return; }
      if (!existing && board.kpis.length >= MAX_KPIS) throw new Error(`Maximum ${MAX_KPIS} KPIs per board: remove one, or use another board.`);
      claim(board, meta);
      const at = new Date().toISOString();
      const kpi = { ...existing, label: existing?.label || name, value: text(value, 40), note: note !== undefined ? text(note, 160) : existing?.note || "", updatedAt: at };
      const isChanged = Boolean(existing) && existing.value !== kpi.value;
      if (isChanged) Object.assign(kpi, { previous: existing.value, changedAt: at });
      if (isChanged || !existing?.history) kpi.history = [...(existing?.history || []), { value: kpi.value, at }].slice(-MAX_HISTORY);
      board.kpis = existing ? board.kpis.map((entry) => (entry === existing ? kpi : entry)) : [...board.kpis, kpi];
    }, { create: !remove });
  }

  // The first feature creates the mission, owned by the agent that lists it.
  async setFeature(projectId, slug, ref, value = {}, meta = {}) {
    return this.#mutate(projectId, slug, (board) => {
      claim(board, meta);
      const { features, feature, created } = upsertFeature(board.features, ref, value);
      board.features = features;
      // A closed mission that starts again shows again, up to its next end.
      if (features.some(({ status }) => status !== "done")) board.dismissedAt = null;
      return { feature, created, progress: progressCounts(features) };
    }, { create: true });
  }

  // The founder answers a blocked feature: it goes back to work, the owner agent is told by the caller.
  async answerFeature(projectId, slug, ref, answer) {
    return this.#mutate(projectId, slug, (board) => {
      const { features, feature } = answerFeature(board.features, ref, answer);
      board.features = features;
      board.dismissedAt = null;
      return { feature, agentId: board.agentId, title: board.title, boardId: board.id };
    });
  }

  // A feature in review ends: the founder closed it, or "commit" is the merged one.
  async closeFeature(projectId, slug, ref, { commit } = {}) {
    return this.#mutate(projectId, slug, (board) => {
      const { features, feature } = closeFeature(board.features, ref, { commit });
      board.features = features;
      return { feature };
    });
  }

  // Boards the mission watchdog follows: an owner and features left to finish, or a question to take back from the inbox, its feature removed included. The watch notes live in the board, away from its updatedAt.
  async watchable(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) return [];
    return (await this.#readAll(projectId)).filter((board) => board.agentId && !board.dismissedAt && (board.features.some((feature) => feature.status !== "done") || Object.keys(board.watch?.asked || {}).length));
  }

  async patchWatch(projectId, slug, change) {
    return this.#mutate(projectId, slug, (board) => { board.watch = change(board.watch || {}) || board.watch; return board.watch; }, { touch: false });
  }

  // The user closed a finished mission: conversations and agent lists stop showing it.
  async dismissMission(projectId, slug) {
    return this.#mutate(projectId, slug, (board) => {
      const { done, total } = summarizeSteps(missionSteps(board));
      if (!total || done < total) throw Object.assign(new Error("This mission still has steps to finish."), { statusCode: 409 });
      board.dismissedAt = new Date().toISOString();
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
    return (await this.#readAll(projectId)).filter((board) => ids.has(board.agentId) && board.features.length);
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
    const boards = await this.#readAll(projectId);
    return boards.map((board) => ({
      agentId: board.agentId || null,
      agentName: board.agentName || null,
      mission: { projectId, boardId: board.id, title: board.title, updatedAt: board.updatedAt, isDismissed: Boolean(board.dismissedAt), ...summarizeSteps(missionSteps(board)), features: featureCards(board) },
    }));
  }

  // Every board of the project that has steps, whether or not an agent still runs it: the Missions page.
  async overview(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) return [];
    return (await this.#missions(projectId)).filter((entry) => entry.mission.total).map(({ agentId, agentName, mission }) => ({ ...mission, agentId, agentName }));
  }

  // The mission an agent is on now, by its stable id or its session id; null when it has none.
  async missionOf(projectId, agentIds) {
    if (!PROJECT_ID.test(String(projectId || ""))) return null;
    const missions = await this.#missions(projectId);
    return currentMission(missions.filter((entry) => agentIds.includes(entry.agentId)).map((entry) => entry.mission));
  }

  async addReport(projectId, slug, { title, url, date, fileName, content }, meta = {}) {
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
      claim(board, meta);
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

  async reportFile(projectId, slug, name) {
    if (!REPORT_FILE.test(String(name || ""))) throw new Error("File not found.");
    const file = path.join(this.filesDir(projectId, slug), name);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) throw new Error("File not found.");
    return { file, type: REPORT_TYPES[name.split(".").pop().toLowerCase()] };
  }
}
