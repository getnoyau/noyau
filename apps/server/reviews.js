// SPDX-License-Identifier: AGPL-3.0-only
// "À valider" queue: what agents prepare (posts, videos, texts) waits here for the founder's edit, comments and decision.
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";

const REVIEW_KINDS = ["text", "image", "video", "file"];
const LIMITS = { title: 200, text: 20_000, caption: 5_000, comment: 4_000, name: 120 };
const MAX_REVISIONS = 30;
const MAX_COMMENTS = 200;
// Decided items beyond this many per project are dropped, oldest first.
const MAX_DECIDED = 200;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const clean = (value, max) => String(value ?? "").trim().slice(0, max);
const list = (value) => (Array.isArray(value) ? value : []);

function cleanMedia(media) {
  if (!media || typeof media !== "object") return {};
  const out = {};
  const file = clean(media.file, 255);
  if (file) {
    if (/[\\/]|^\.\.?$/.test(file)) throw fail("Enter a project filename without a folder path.");
    out.file = file;
  }
  const url = clean(media.url, 2000);
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { throw fail("Invalid media link."); }
    if (parsed.protocol !== "https:") throw fail("Media link: https only.");
    out.url = parsed.toString();
  }
  return out;
}

function cleanTime(value) {
  if (value === null || value === "") return null;
  if (value === undefined) return undefined;
  const time = typeof value === "number" ? value : Date.parse(String(value));
  if (!Number.isFinite(time)) throw fail("Date de publication illisible.");
  return time;
}

export class ReviewService {
  constructor({ file, now = () => Date.now() }) {
    this.store = new SessionStore(file);
    this.now = now;
  }

  load() {
    return this.store.load();
  }

  list(projectId, { status, runId } = {}) {
    return Object.values(this.store.all())
      .filter((item) => item.projectId === projectId && (!status || item.status === status) && (!runId || item.runId === runId))
      .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  pending(projectId) {
    return this.list(projectId, { status: "pending" });
  }

  get(projectId, id) {
    const item = this.store.get(id);
    if (!item || item.projectId !== projectId) throw fail("Item not found in the \"To review\" queue.", 404);
    return item;
  }

  // Idempotent submit: an id, or the same run step, reopens the item it names (new revision) instead of adding a duplicate.
  // purpose is set by Noyau itself (a secret access request), never by the agent's input.
  async submit(projectId, input = {}, by = {}, { purpose = null } = {}) {
    const runId = clean(input.runId, 80) || null;
    const stepId = clean(input.stepId, 80) || null;
    const existing = input.id ? this.get(projectId, String(input.id))
      : runId && stepId ? this.list(projectId, { runId }).find((item) => item.stepId === stepId && item.status !== "approved") : null;
    if (existing) {
      if (existing.status === "approved") throw fail("Already approved: submit a new item.", 409);
      this.revise(existing, input, by.name || "agent");
      existing.status = "pending";
      existing.decidedAt = null;
      return this.save(existing);
    }
    const kind = REVIEW_KINDS.includes(input.kind) ? input.kind : "text";
    const title = clean(input.title, LIMITS.title);
    if (!title) throw fail("Title required.");
    const media = cleanMedia(input.media);
    if (kind !== "text" && !media.file && !media.url) throw fail("A media item (project file or https link) is required for this type.");
    const at = this.now();
    const item = {
      id: `rv_${crypto.randomBytes(6).toString("hex")}`, projectId, runId, stepId, kind, title,
      text: clean(input.text, LIMITS.text), caption: clean(input.caption, LIMITS.caption), media,
      scheduledAt: cleanTime(input.scheduledAt) ?? null, status: "pending", comments: [], revisions: [],
      createdBy: { agentId: by.agentId || null, name: clean(by.name, LIMITS.name) || "agent" }, createdAt: at, updatedAt: at, decidedAt: null,
      ...(purpose ? { purpose } : {}),
    };
    await this.prune(projectId);
    return this.save(item);
  }

  // The founder edits text, caption, title or date in place; the previous text stays in the revisions.
  async edit(projectId, id, input = {}, author = "founder") {
    const item = this.get(projectId, id);
    if (item.status !== "pending") throw fail("This item has already been decided.", 409);
    this.revise(item, input, author);
    return this.save(item);
  }

  revise(item, input, author) {
    const next = {
      title: input.title === undefined ? item.title : clean(input.title, LIMITS.title) || item.title,
      text: input.text === undefined ? item.text : clean(input.text, LIMITS.text),
      caption: input.caption === undefined ? item.caption : clean(input.caption, LIMITS.caption),
    };
    if (next.text !== item.text || next.caption !== item.caption) {
      item.revisions = [...list(item.revisions), { at: this.now(), text: item.text, caption: item.caption, by: clean(author, LIMITS.name) }].slice(-MAX_REVISIONS);
    }
    Object.assign(item, next);
    if (input.media !== undefined) {
      const media = cleanMedia(input.media);
      if (media.file || media.url) item.media = media;
    }
    const scheduledAt = cleanTime(input.scheduledAt);
    if (scheduledAt !== undefined) item.scheduledAt = scheduledAt;
  }

  async comment(projectId, id, text, author = { kind: "founder", name: "" }) {
    const item = this.get(projectId, id);
    const body = clean(text, LIMITS.comment);
    if (!body) throw fail("Commentaire vide.");
    if (list(item.comments).length >= MAX_COMMENTS) throw fail("Too many comments on this item.", 409);
    const comment = { id: `c_${crypto.randomBytes(4).toString("hex")}`, at: this.now(), author: { kind: author.kind === "agent" ? "agent" : "founder", name: clean(author.name, LIMITS.name) }, text: body, appliedAt: null };
    item.comments = [...list(item.comments), comment];
    await this.save(item);
    return { item, comment };
  }

  // The agent marks the comments it took into account; none named = every open one.
  async applied(projectId, id, commentIds = []) {
    const item = this.get(projectId, id);
    const wanted = new Set(list(commentIds).map(String));
    const at = this.now();
    for (const comment of list(item.comments)) {
      if (comment.author?.kind === "founder" && !comment.appliedAt && (!wanted.size || wanted.has(comment.id))) comment.appliedAt = at;
    }
    return this.save(item);
  }

  async decide(projectId, id, decision, { note, name } = {}) {
    if (!["approve", "reject"].includes(decision)) throw fail("Expected decision: approve or reject.");
    const item = this.get(projectId, id);
    if (item.status !== "pending") throw fail("This item has already been decided.", 409);
    if (clean(note, LIMITS.comment)) await this.comment(projectId, id, note, { kind: "founder", name });
    item.status = decision === "approve" ? "approved" : "rejected";
    item.decidedAt = this.now();
    return this.save(item);
  }

  async save(item) {
    item.updatedAt = this.now();
    await this.store.set(item.id, item);
    return item;
  }

  async prune(projectId) {
    const decided = this.list(projectId).filter((item) => item.status !== "pending").sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0));
    for (const item of decided.slice(MAX_DECIDED - 1)) delete this.store.data[item.id];
  }
}

// Founder comments the agent has not applied yet: what `noyau-playbook.mjs comments` shows.
export const openComments = (item) => list(item.comments).filter((comment) => comment.author?.kind === "founder" && !comment.appliedAt);
