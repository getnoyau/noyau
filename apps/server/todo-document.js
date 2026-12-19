// SPDX-License-Identifier: AGPL-3.0-only
// The tasks file format: plain Markdown (headings = folders, checkboxes = tasks) that stays readable and editable
// in Obsidian, with Noyau's fields kept in a trailing <!-- noyau:{...} --> comment on each line.
// dueDate "YYYY-MM-DD" is optional, and so is dueTime "HH:MM" (24 h): it only exists with a dueDate.
import crypto from "node:crypto";

// Past 20 tasks, losing more than 80 % at once looks like a failed read, not a cleanup.
export const MASS_LOSS_MIN_TASKS = 20;
export const MASS_LOSS_RATIO = 0.2;

export const TODO_ID = /^todo-[a-z0-9]+-[a-f0-9]{6}$/;
const FOLDER_ID = /^folder-[a-z0-9]+-[a-f0-9]{6}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TASK = /^(\s*[-*]\s+\[)([ xX/?\-])(\]\s+)(.*)$/;
export const HEADING = /^(#{1,6}\s+)(.*)$/;
const METADATA = /\s*<!--\s*noyau:(\{.*\})\s*-->\s*$/;
const DUE_DATE = /(?:\s+📅\s*|\s+⏳\s*|\s+\[due::\s*|\s+\bdue:\s*|\s+#due\/)(\d{4}-\d{2}-\d{2})\b\s*\]?/i;
const STATUS_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ROOT_FOLDER = "root";
export const ROOT_NAME = "Sans dossier";
const TASK_TYPES = ["bug", "feature", "chore"];
const PR_STATES = ["OPEN", "DRAFT", "MERGED", "CLOSED"];
export const TICKET_KEY = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const AGENT_AUTHORS = ["antigravity", "codex", "claude", "agent"];
// Old comments stored the user's repeated request as "<date> · demandé à nouveau : <text>".
const LEGACY_PROMPT_COMMENT = /^(?:\d{1,2}\/\d{1,2}\/\d{2,4}[^·]*·\s*)?demandé à nouveau\s*:\s*(.+)$/i;
const HIGH_PRIORITY_TEXT = /#(urgent|p1|haute|high)\b|crash|plante|arrêt\s+brutal|faille|sécurité/i;
const LOW_PRIORITY_TEXT = /#(p3|basse|low)\b/i;

export function countTaskLines(content) {
  return (String(content || "").match(/^\s*- \[.\]/gm) || []).length;
}

export function newId(kind) {
  return `${kind}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

export function cleanText(value) {
  return String(value || "").replace(/<!--.*?-->/g, "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

export function cleanCommentText(value) {
  return String(value || "").replace(/<!--.*?-->/g, "").replace(/[\r\n]+/g, "\n").trim().slice(0, 2000);
}

// A short name field (author, assignee…): null when missing or empty.
function cleanName(value) {
  return typeof value === "string" && value ? cleanText(value).slice(0, 50) : null;
}

export function validDate(value) {
  if (!DATE.test(String(value || ""))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Optional time of day of a due date, 24 h "HH:MM".
export function validTime(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function validStatus(value) {
  return typeof value === "string" && STATUS_ID.test(value);
}

export function validTimestamp(value) {
  if (typeof value !== "string" || value.length > 30) return false;
  return !Number.isNaN(new Date(value).getTime());
}

export function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function shiftDate(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
}

function cleanPr(value) {
  const number = Number(value?.number);
  if (!value || typeof value !== "object" || !Number.isInteger(number) || number <= 0) return null;
  const state = String(value.state || "OPEN").toUpperCase();
  const url = typeof value.url === "string" && /^https:\/\/[^\s"<>]{1,400}$/.test(value.url) ? value.url : null;
  return {
    number,
    state: PR_STATES.includes(state) ? state : "OPEN",
    ...(url ? { url } : {}),
    ...(["github", "gitlab"].includes(value.provider) ? { provider: value.provider } : {}),
  };
}

// Jira issue the task mirrors: written by the Jira sync only (the PATCH route never accepts it).
function cleanJira(value) {
  if (!value || typeof value !== "object" || !TICKET_KEY.test(String(value.key || ""))) return null;
  const url = typeof value.url === "string" && /^https?:\/\/[^\s"<>]{1,400}$/.test(value.url) ? value.url : null;
  return {
    key: value.key,
    ...(url ? { url } : {}),
    ...(value.status ? { status: cleanText(value.status).slice(0, 60) } : {}),
    ...(typeof value.synced === "string" && /^[\w-]{1,40}$/.test(value.synced) ? { synced: value.synced } : {}),
    ...(validTimestamp(value.commentedAt) ? { commentedAt: value.commentedAt } : {}),
    ...(value.error ? { error: cleanText(value.error).slice(0, 200) } : {}),
  };
}

function cleanProposal(value) {
  if (!value || typeof value !== "object" || value.kind !== "done") return null;
  return {
    kind: "done",
    evidence: cleanText(value.evidence).slice(0, 200),
    at: validTimestamp(value.at) ? value.at : new Date().toISOString(),
    ...(value.by ? { by: cleanText(value.by).slice(0, 50) } : {}),
  };
}

const REVIEW_STATES = ["running", "approved", "changes", "exhausted", "failed", "unavailable"];
const REVIEW_ENGINE = /^[a-z][a-z0-9-]{0,30}$/;
// Second-model review summary: written by the review service only (the PATCH route never accepts it).
function cleanReview(value) {
  if (!value || typeof value !== "object" || !REVIEW_STATES.includes(value.state)) return null;
  const counts = {};
  for (const key of ["blocker", "major", "minor", "nit"]) counts[key] = Math.max(0, Math.min(999, Number.parseInt(value.counts?.[key], 10) || 0));
  const round = Math.max(1, Math.min(9, Number.parseInt(value.round, 10) || 1));
  const engine = REVIEW_ENGINE.test(String(value.reviewer?.engine || "")) ? value.reviewer.engine : null;
  const model = /^[a-zA-Z0-9._:/-]{1,100}$/.test(String(value.reviewer?.model || "")) ? value.reviewer.model : null;
  return {
    state: value.state,
    mode: value.mode === "required" ? "required" : "suggest",
    round,
    maxRounds: Math.max(round, Math.min(9, Number.parseInt(value.maxRounds, 10) || round)),
    ...(engine ? { reviewer: { engine, model } } : {}),
    ...(/^[a-f0-9]{7,40}$/i.test(String(value.head || "")) ? { head: value.head.toLowerCase() } : {}),
    counts,
    summary: cleanText(value.summary || "").slice(0, 400),
    mergeBlocked: value.mergeBlocked === true,
    at: validTimestamp(value.at) ? value.at : new Date().toISOString(),
  };
}

// Lifecycle links (session, branch, PR, commit, ticket key, proposal): optional, written only when set, so older files stay as they are.
export const LINK_FIELDS = {
  sessionId: (value) => (typeof value === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(value) ? value : null),
  branch: (value) => (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value) && !value.includes("..") ? value : null),
  commit: (value) => (typeof value === "string" && /^[a-f0-9]{7,40}$/i.test(value) ? value.toLowerCase() : null),
  key: (value) => (typeof value === "string" && TICKET_KEY.test(value.toUpperCase()) ? value.toUpperCase() : null),
  type: (value) => (TASK_TYPES.includes(value) ? value : null),
  pr: cleanPr,
  jira: cleanJira,
  proposal: cleanProposal,
  aiReview: cleanReview,
};

export function readLinks(source) {
  const links = {};
  for (const [field, clean] of Object.entries(LINK_FIELDS)) {
    const value = clean(source?.[field]);
    if (value !== null) links[field] = value;
  }
  return links;
}

function readMetadata(body) {
  const match = body.match(METADATA);
  if (!match) return { metadata: {}, body };
  const rest = body.replace(METADATA, "").trimEnd();
  try {
    return { metadata: JSON.parse(match[1]), body: rest };
  } catch {
    return { metadata: {}, body: rest };
  }
}

// A person's comment keeps its account id so the UI shows that account's photo; agents have none.
export function commentAuthorId(comment, kind) {
  const isValid = kind === "user" && typeof comment?.authorId === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(comment.authorId);
  return isValid ? { authorId: comment.authorId } : {};
}

function commentKind(comment) {
  if (comment.kind === "agent" || comment.authorKind === "agent") return "agent";
  if (comment.kind === "user" || comment.authorKind === "user") return "user";
  return null;
}

function parseComment(comment) {
  let text = cleanCommentText(comment.text);
  let author = cleanName(comment.author);
  let kind = commentKind(comment);
  const promptMatch = text.match(LEGACY_PROMPT_COMMENT);
  if (promptMatch) {
    text = promptMatch[1].trim();
    kind = "user";
    if (!author || author === "Noyau") author = "Moi";
  } else if (!kind) {
    kind = AGENT_AUTHORS.includes((author || "").toLowerCase()) ? "agent" : "user";
  }
  return {
    id: typeof comment.id === "string" && comment.id ? comment.id : newId("comment"),
    text,
    createdAt: validTimestamp(comment.createdAt) ? comment.createdAt : new Date().toISOString(),
    ...(author ? { author } : {}),
    ...commentAuthorId(comment, kind),
    kind,
  };
}

function parseComments(value) {
  if (!Array.isArray(value)) return [];
  const comments = [];
  for (const comment of value) {
    if (comment && typeof comment.text === "string" && comment.text.trim()) comments.push(parseComment(comment));
  }
  return comments;
}

// Custom columns live in the metadata: the Markdown keeps a checkbox readable by hand.
function parseStatus(metadata, mark) {
  if (validStatus(metadata.status)) return metadata.status;
  if (mark.toLowerCase() === "x") return "done";
  if (mark === "/" || mark === "?") return "review";
  return "todo";
}

// Without a stored priority, guessed from the text: emoji or tag, then words that sound urgent.
function parsePriority(metadata, body) {
  if (["high", "medium", "low"].includes(metadata.priority)) return metadata.priority;
  if (body.includes("🔴") || HIGH_PRIORITY_TEXT.test(body)) return "high";
  if (body.includes("🟢") || LOW_PRIORITY_TEXT.test(body)) return "low";
  return "medium";
}

// A heading is a folder: the file stays readable by hand in Obsidian.
function parseFolder(heading, lineIndex) {
  const { metadata, body } = readMetadata(heading[2]);
  const id = FOLDER_ID.test(metadata.folderId) ? metadata.folderId : newId("folder");
  const projectId = typeof metadata.projectId === "string" ? metadata.projectId : null;
  const parentId = typeof metadata.parentId === "string" ? metadata.parentId : null;
  const isDirty = id !== metadata.folderId || metadata.projectId !== projectId || (metadata.parentId || null) !== parentId;
  const folder = { id, name: cleanText(body) || "Dossier", projectId, parentId, lineIndex, prefix: heading[1] };
  return { folder, isDirty };
}

// A checkbox line. isDirty: a field was missing or normalised, so the file must be written back.
function parseTask(match, lineIndex, folderId) {
  const { metadata, body: withoutMetadata } = readMetadata(match[4]);
  let body = withoutMetadata;
  const dueMatch = body.match(DUE_DATE);
  const dueDate = validDate(metadata.dueDate) ? metadata.dueDate : dueMatch?.[1] || null;
  if (dueMatch) body = body.replace(DUE_DATE, "").trimEnd();
  const id = TODO_ID.test(metadata.id) ? metadata.id : newId("todo");
  const status = parseStatus(metadata, match[2]);
  const completed = status === "done";
  const priority = parsePriority(metadata, body);
  const reminderKey = !completed && typeof metadata.reminderKey === "string" ? metadata.reminderKey : null;
  const completedAt = completed && validTimestamp(metadata.completedAt) ? metadata.completedAt : null;
  const shared = typeof metadata.shared === "boolean" ? metadata.shared : false;
  const assignee = cleanName(metadata.assignee);
  const isDirty = id !== metadata.id
    || metadata.dueDate !== dueDate
    || metadata.reminderKey !== reminderKey
    || (metadata.completedAt || null) !== completedAt
    || metadata.status !== status
    || (metadata.priority || null) !== priority
    || (metadata.shared || false) !== shared
    || (metadata.assignee || null) !== assignee;
  const task = {
    id,
    text: cleanText(body),
    completed,
    completedAt,
    activityAt: validTimestamp(metadata.activityAt) ? metadata.activityAt : null,
    createdAt: validTimestamp(metadata.createdAt) ? metadata.createdAt : null,
    status,
    priority,
    comments: parseComments(metadata.comments),
    dueDate,
    dueTime: dueDate && validTime(metadata.dueTime) ? metadata.dueTime : null,
    ...(validDate(metadata.startDate) ? { startDate: metadata.startDate } : {}),
    projectId: typeof metadata.projectId === "string" ? metadata.projectId : null,
    folderId,
    reminderKey,
    kind: metadata.kind === "agent" || metadata.authorKind === "agent" ? "agent" : "user",
    author: cleanName(metadata.author),
    assignee,
    takenBy: cleanName(metadata.takenBy),
    shared,
    ...readLinks(metadata),
    lineIndex,
    prefix: `${match[1]}${match[3]}`,
  };
  return { task, isDirty };
}

export function parseDocument(content) {
  const lines = String(content).split(/\r?\n/);
  const tasks = [];
  const folders = [];
  let dirty = false;
  let currentFolder = ROOT_FOLDER;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const heading = line.match(HEADING);
    if (heading) {
      const { folder, isDirty } = parseFolder(heading, lineIndex);
      folders.push(folder);
      currentFolder = folder.id;
      if (isDirty) dirty = true;
      continue;
    }
    const match = line.match(TASK);
    if (!match) continue;
    const { task, isDirty } = parseTask(match, lineIndex, currentFolder);
    tasks.push(task);
    if (isDirty) dirty = true;
  }
  return { lines, tasks, folders, dirty };
}

function taskStatus(task) {
  if (task.status === "done" || task.completed) return "done";
  return validStatus(task.status) ? task.status : "todo";
}

export function renderTask(task) {
  const status = taskStatus(task);
  let mark = " ";
  if (status === "done") mark = "x";
  else if (status === "review") mark = "/";
  const metadata = {
    id: task.id,
    projectId: task.projectId || null,
    dueDate: task.dueDate || null,
    reminderKey: task.reminderKey || null,
    completedAt: task.completedAt || null,
    activityAt: task.activityAt || null,
    status,
  };
  if (task.dueDate && task.dueTime) metadata.dueTime = task.dueTime;
  // Optional: written only when set, so files without start dates stay as they are.
  if (task.startDate) metadata.startDate = task.startDate;
  if (task.priority) metadata.priority = task.priority;
  if (task.createdAt) metadata.createdAt = task.createdAt;
  if (task.kind === "agent") metadata.kind = "agent";
  if (task.author) metadata.author = task.author;
  if (task.assignee) metadata.assignee = task.assignee;
  if (task.takenBy) metadata.takenBy = task.takenBy;
  if (task.shared) metadata.shared = true;
  Object.assign(metadata, readLinks(task));
  if (Array.isArray(task.comments) && task.comments.length > 0) metadata.comments = task.comments;
  const due = task.dueDate ? ` 📅 ${task.dueDate}` : "";
  return `${task.prefix.slice(0, -2)}${mark}] ${cleanText(task.text)}${due} <!-- noyau:${JSON.stringify(metadata)} -->`;
}

// The project a folder belongs to: its own, or the closest parent's.
export function resolveFolderProjectId(folder, folderList) {
  let current = folder;
  while (current) {
    if (current.projectId) return current.projectId;
    current = current.parentId ? folderList.find((item) => item.id === current.parentId) : null;
  }
  return null;
}

export function renderFolder(folder) {
  const metadata = { folderId: folder.id, projectId: folder.projectId || null };
  if (folder.parentId) metadata.parentId = folder.parentId;
  const prefix = folder.prefix || (folder.parentId ? "### " : "## ");
  return `${prefix}${folder.name} <!-- noyau:${JSON.stringify(metadata)} -->`;
}
