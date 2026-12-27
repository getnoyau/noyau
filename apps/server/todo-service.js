// SPDX-License-Identifier: AGPL-3.0-only
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createGvfsMount } from "./gvfs-mount.js";
import {
  HEADING,
  LINK_FIELDS,
  MASS_LOSS_MIN_TASKS,
  MASS_LOSS_RATIO,
  ROOT_FOLDER,
  ROOT_NAME,
  TICKET_KEY,
  TODO_ID,
  cleanCommentText,
  cleanText,
  commentAuthorId,
  countTaskLines,
  localDate,
  newId,
  parseDocument,
  readLinks,
  renderFolder,
  renderTask,
  resolveFolderProjectId,
  shiftDate,
  validDate,
  validTime,
  validStatus,
  validTimestamp,
} from "./todo-document.js";

const defaultMount = createGvfsMount();

function assertStartDate(startDate, dueDate) {
  if (!startDate) return;
  if (!validDate(startDate)) throw new Error("Invalid start date.");
  if (dueDate && startDate > dueDate) throw new Error("The start date is after the due date.");
}

export class TodoService {
  // Process-wide write count: same size and mtime after a move make stat alone an unreliable change signal.
  static writes = 0;

  constructor({ file, mountUri = null, mount = defaultMount }) {
    this.file = path.resolve(file);
    this.mountUri = mountUri;
    // Only one mount at a time, and after a failure (NAS missing, keyring locked) requests are answered at once
    // for 60 s: otherwise each request waited 15 s in the queue and the browser ran out of connections.
    this.mount = (uri) => {
      if (this.mountFailedAt && Date.now() - this.mountFailedAt < 60_000) return Promise.reject(new Error("Tasks NAS unavailable (keyring locked or NAS offline): retrying in one minute."));
      this.mounting ||= Promise.resolve().then(() => mount(uri)).then(() => { this.mountFailedAt = 0; }, (error) => { this.mountFailedAt = Date.now(); throw error; }).finally(() => { this.mounting = null; });
      return this.mounting;
    };
    this.queue = Promise.resolve();
  }

  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async resolvedFile() {
    const candidates = [this.file];
    if (this.file.includes(".local")) {
      candidates.push(this.file.replace(".local", ""));
    } else if (this.file.includes("server=")) {
      candidates.push(this.file.replace(/(server=[^,]+)(,)/, "$1.local$2"));
    }
    for (const candidate of candidates) {
      try {
        await fs.access(candidate, constants.R_OK | constants.W_OK);
        return candidate;
      } catch {}
    }
    return candidates[0];
  }

  // The folder of the list cannot be reached (NAS away, a place of another computer): never answered with an empty list.
  async ensureDirectory() {
    try {
      await this.reachDirectory();
    } catch (error) {
      throw Object.assign(new Error(`Task list unreachable: ${error.message}`), { statusCode: 409, publicCode: "todo-unreachable" });
    }
  }

  async reachDirectory() {
    const filePath = await this.resolvedFile();
    const directory = path.dirname(filePath);
    try {
      await fs.access(directory, constants.R_OK | constants.W_OK);
    } catch (error) {
      if (!this.mountUri) throw error;
      await this.mount(this.mountUri);
      const recheckPath = await this.resolvedFile();
      await fs.access(path.dirname(recheckPath), constants.R_OK | constants.W_OK);
    }
  }

  async readDocument() {
    await this.ensureDirectory();
    const filePath = await this.resolvedFile();
    try {
      // The file (often on a network share, sometimes large) was re-read and re-parsed on every call: the parse is kept until it changes.
      const stat = await fs.stat(filePath);
      const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
      if (this.parsed?.key === key) return structuredClone(this.parsed.document);
      const document = parseDocument(await fs.readFile(filePath, "utf8"));
      this.parsed = { key, document: structuredClone(document) };
      return document;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      // A tired NAS mount answers ENOENT while the file exists: remount and re-read
      // before concluding the list is empty, otherwise the tasks vanish from the interface.
      if (this.mountUri) {
        await this.mount(this.mountUri);
        const retryPath = await this.resolvedFile();
        try {
          return parseDocument(await fs.readFile(retryPath, "utf8"));
        } catch (retry) {
          if (retry.code !== "ENOENT") throw retry;
        }
      }
      const siblings = await fs.readdir(path.dirname(filePath)).catch(() => null);
      if (siblings === null) throw new Error("dossier du vault illisible");
      if (siblings.includes(path.basename(filePath))) throw new Error("file present but unreadable");
      const recovered = await this.recoverFile(filePath, siblings);
      if (recovered !== null) return parseDocument(recovered);
      return parseDocument("");
    }
  }

  renderLines(document) {
    document.tasks.forEach((task) => { document.lines[task.lineIndex] = renderTask(task); });
    document.folders.forEach((folder) => { document.lines[folder.lineIndex] = renderFolder(folder); });
    return document.lines;
  }

  // A failed rename on a network share can leave the file missing: never overwrite it after an empty read.
  // A copy left by a previous write is always better than an empty list.
  async recoverFile(filePath, siblings) {
    const candidates = [];
    for (const suffix of [".noyau-tmp", ".noyau-prev"]) {
      if (!siblings.includes(`${path.basename(filePath)}${suffix}`)) continue;
      const candidate = `${filePath}${suffix}`;
      const stat = await fs.stat(candidate).catch(() => null);
      if (stat?.size > 0) candidates.push({ candidate, mtime: stat.mtimeMs });
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    for (const { candidate } of candidates) {
      const content = await fs.readFile(candidate, "utf8").catch(() => "");
      if (!countTaskLines(content)) continue;
      await fs.copyFile(candidate, filePath);
      console.warn(`Todo: ${filePath} missing, restored from ${path.basename(candidate)}.`);
      return content;
    }
    return null;
  }

  // Atomic write with a copy of the previous state, refusing a sudden drop in the number of tasks.
  async replaceFile(content, { allowShrink = false } = {}) {
    const filePath = await this.resolvedFile();
    let previous = null;
    try {
      previous = await fs.readFile(filePath, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error(`Todo unreadable before write, nothing written: ${error.message}`);
    }
    if (previous !== null && !allowShrink) {
      const before = countTaskLines(previous);
      const after = countTaskLines(content);
      if (before >= MASS_LOSS_MIN_TASKS && after < before * MASS_LOSS_RATIO) {
        throw new Error(`Todo write refused: ${before} tasks would become ${after}. File left intact.`);
      }
    }
    if (previous) await fs.writeFile(`${filePath}.noyau-prev`, previous, { mode: 0o600 });
    const temporary = `${filePath}.noyau-tmp`;
    // Same size and same timestamp (a few ms) after a move: the parse cache must be dropped on every write.
    this.parsed = null;
    TodoService.writes += 1;
    try {
      await fs.writeFile(temporary, content, { mode: 0o600 });
      for (let attempt = 0; ; attempt += 1) {
        try {
          await fs.rename(temporary, filePath);
          return;
        } catch (error) {
          // gvfs SMB sometimes answers EEXIST on a replacing rename: retry without deleting the target.
          if (error.code !== "EEXIST" || attempt >= 2) throw error;
          await new Promise((resolve) => { setTimeout(resolve, 400 * (attempt + 1)); });
        }
      }
    } finally {
      TodoService.writes += 1;
    }
  }

  async saveLines(lines) {
    await this.replaceFile(lines.join("\n"));
  }

  async writeDocument(document) {
    await this.saveLines(this.renderLines(document));
  }

  // Writes lines already reordered, then re-reads: line indexes stay consistent.
  async saveAndRead(lines) {
    await this.saveLines(lines);
    return this.readDocument();
  }

  sectionEnd(document, folderId) {
    const index = document.folders.findIndex((folder) => folder.id === folderId);
    if (index < 0) return document.folders[0]?.lineIndex ?? document.lines.length;
    const next = document.folders[index + 1];
    let end = next ? next.lineIndex : document.lines.length;
    // The blank line before the next heading is kept: the Markdown stays airy in Obsidian.
    while (end > 0 && document.lines[end - 1] === "") end -= 1;
    return end;
  }

  folderTasks(document, folderId) {
    return document.tasks.filter((task) => task.folderId === folderId);
  }

  dropLine(document, folderId) {
    const tasks = this.folderTasks(document, folderId);
    return tasks.length ? tasks.at(-1).lineIndex + 1 : this.sectionEnd(document, folderId);
  }

  // A task must never stick to the next heading: the heading is pushed down by a blank line.
  insertTaskLine(lines, at, line) {
    lines.splice(at, 0, ...(HEADING.test(lines[at] || "") ? [line, ""] : [line]));
    return lines;
  }

  relocate(document, task, targetLine) {
    const lines = this.renderLines(document);
    const [line] = lines.splice(task.lineIndex, 1);
    return this.insertTaskLine(lines, targetLine > task.lineIndex ? targetLine - 1 : targetLine, line);
  }

  payload(document) {
    const folders = [
      ...document.folders.map(({ lineIndex, prefix, ...folder }) => ({
        ...folder,
        parentId: folder.parentId || null,
      })),
      { id: ROOT_FOLDER, name: ROOT_NAME, projectId: null, parentId: null },
    ];
    const todos = document.tasks.map(({ lineIndex, prefix, reminderKey, ...task }, order) => ({
      ...task,
      status: task.status || (task.completed ? "done" : "todo"),
      comments: task.comments || [],
      priority: task.priority || null,
      order,
    }));
    return { todos, folders };
  }

  taskPayload(document, id) {
    const task = document.tasks.find((item) => item.id === id);
    if (!task) return null;
    const { lineIndex, prefix, reminderKey, ...payload } = task;
    return {
      ...payload,
      status: task.status || (task.completed ? "done" : "todo"),
      comments: task.comments || [],
      priority: task.priority || null,
    };
  }

  // Where a task or folder lives: used to route an action to the right profile.
  find(id) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) return null;
      return { id, folderId: task.folderId, projectId: document.folders.find((item) => item.id === task.folderId)?.projectId || null };
    });
  }

  folder(id) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      return document.folders.find((item) => item.id === id) || null;
    });
  }

  list() {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      if (document.dirty) await this.writeDocument(document);
      return this.payload(document);
    });
  }

  // One project = one folder: what is missing is created and names are kept in step.
  syncProjectFolders(projects = []) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      let lines = this.renderLines(document);
      let changed = document.dirty;
      for (const project of projects) {
        const folder = document.folders.find((item) => item.projectId === project.id && !item.parentId);
        if (folder) {
          const name = cleanText(project.name) || folder.name;
          if (folder.name !== name) {
            folder.name = name;
            lines[folder.lineIndex] = renderFolder(folder);
            changed = true;
          }
          continue;
        }
        if (lines.length && lines.at(-1) !== "") lines.push("");
        const created = { id: newId("folder"), name: cleanText(project.name) || "Projet", projectId: project.id, parentId: null, lineIndex: lines.length, prefix: "## " };
        lines.push(renderFolder(created));
        document.folders.push(created);
        changed = true;
      }
      if (!changed) return this.payload(document);
      return this.payload(await this.saveAndRead(lines));
    });
  }

  addFolder({ name, projectId = null, parentId = null }) {
    return this.enqueue(async () => {
      const value = cleanText(name);
      if (!value) throw new Error("Folder name required.");
      const document = await this.readDocument();
      const parent = parentId ? document.folders.find((f) => f.id === parentId) : null;
      let targetProjectId = projectId || null;
      let checkParent = parent;
      while (checkParent) {
        if (checkParent.projectId) {
          targetProjectId = checkParent.projectId;
          break;
        }
        checkParent = checkParent.parentId ? document.folders.find((f) => f.id === checkParent.parentId) : null;
      }
      if (document.folders.some((folder) =>
        (folder.parentId || null) === (parent?.id || null) &&
        folder.name.toLowerCase() === value.toLowerCase()
      )) {
        throw new Error("Folder already exists.");
      }
      const lines = this.renderLines(document);
      const prefix = parent ? "### " : "## ";
      const folderObj = {
        id: newId("folder"),
        name: value,
        projectId: targetProjectId,
        parentId: parent?.id || null,
        prefix,
      };
      if (parent) {
        const insertAt = this.sectionEnd(document, parent.id);
        if (lines[insertAt - 1] !== "") {
          lines.splice(insertAt, 0, "", renderFolder(folderObj));
        } else {
          lines.splice(insertAt, 0, renderFolder(folderObj));
        }
      } else {
        if (lines.length && lines.at(-1) !== "") lines.push("");
        lines.push(renderFolder(folderObj));
      }
      return this.payload(await this.saveAndRead(lines));
    });
  }

  renameFolder(id, name) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      const folder = document.folders.find((item) => item.id === id);
      if (!folder) throw new Error("Folder not found.");
      if (folder.projectId && !folder.parentId) throw new Error("Project folder: rename the project.");
      const value = cleanText(name);
      if (!value) throw new Error("Folder name required.");
      folder.name = value;
      await this.writeDocument(document);
      return this.payload(document);
    });
  }

  // Lossless removal: the folder's tasks move to the parent, or out of any folder.
  removeFolder(id, { force = false } = {}) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      const folder = document.folders.find((item) => item.id === id);
      if (!folder) throw new Error("Folder not found.");
      if (folder.projectId && !folder.parentId && !force) throw new Error("Project folder: delete the project.");
      const lines = this.renderLines(document);
      const moved = this.folderTasks(document, id).map((task) => ({ line: lines[task.lineIndex], lineIndex: task.lineIndex }));
      const removed = new Set([folder.lineIndex, ...moved.map((item) => item.lineIndex)]);
      const kept = lines.filter((line, index) => !removed.has(index));
      const targetEnd = folder.parentId
        ? this.sectionEnd(document, folder.parentId)
        : kept.findIndex((line) => HEADING.test(line));
      const insertAt = targetEnd < 0 ? kept.length : targetEnd;
      kept.splice(insertAt, 0, ...moved.map((item) => item.line));
      return this.payload(await this.saveAndRead(kept));
    });
  }

  // Folders (with their sub-folders) of the projects `isGone` names. Their tasks and notes move out of any folder;
  // `emptyOnly` leaves a project's folders alone when one of them still holds something.
  removeProjectFolders(isGone, { emptyOnly = false } = {}) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      const sections = document.folders.map((folder, index) => ({
        folder,
        projectId: resolveFolderProjectId(folder, document.folders),
        end: document.folders[index + 1]?.lineIndex ?? document.lines.length,
      })).filter(({ projectId }) => projectId && isGone(projectId));
      const content = ({ folder, end }) => document.lines.slice(folder.lineIndex + 1, end).filter((line) => line.trim());
      const used = new Set(emptyOnly ? sections.filter((section) => content(section).length).map((section) => section.projectId) : []);
      const removed = sections.filter((section) => !used.has(section.projectId));
      if (!removed.length) return { removed: 0, moved: 0 };
      const removedIds = new Set(removed.map(({ folder }) => folder.id));
      const moved = document.tasks.filter((task) => removedIds.has(task.folderId));
      for (const task of moved) if (task.projectId && isGone(task.projectId)) task.projectId = null;
      const lines = this.renderLines(document);
      const kept = removed.flatMap(content);
      const insertAt = this.dropLine(document, ROOT_FOLDER);
      for (const { folder, end } of removed.toReversed()) lines.splice(folder.lineIndex, end - folder.lineIndex);
      if (kept.length) lines.splice(insertAt, 0, ...kept, ...(HEADING.test(lines[insertAt] || "") ? [""] : []));
      await this.saveLines(lines);
      return { removed: removed.length, moved: moved.length };
    });
  }

  add({ text, startDate = null, dueDate = null, dueTime = null, projectId = null, folderId = null, status = "todo", priority = "medium", kind = "user", author = null, shared = false, assignee = null, links = {} }) {
    return this.enqueue(async () => {
      const value = cleanText(text);
      if (!value) throw new Error("Task text required.");
      if (dueDate && !validDate(dueDate)) throw new Error("Invalid due date.");
      if (dueTime && !validTime(dueTime)) throw new Error("Invalid due time.");
      assertStartDate(startDate, dueDate);
      const document = await this.readDocument();
      const folder = document.folders.find((item) => item.id === folderId)
        || (projectId ? document.folders.find((item) => item.projectId === projectId) : null);
      const target = folder?.id || ROOT_FOLDER;
      const id = newId("todo");
      const st = validStatus(status) ? status : "todo";
      const prio = priority === null ? null : (["high", "medium", "low"].includes(priority) ? priority : "medium");
      const completed = st === "done";
      const now = new Date().toISOString();
      const completedAt = completed ? now : null;
      const task = {
        id,
        text: value,
        completed,
        completedAt,
        activityAt: now,
        createdAt: now,
        status: st,
        priority: prio,
        comments: [],
        dueDate: dueDate || null,
        dueTime: dueDate && dueTime ? dueTime : null,
        ...(startDate ? { startDate } : {}),
        projectId: folder ? folder.projectId || projectId || null : projectId || null,
        reminderKey: null,
        kind: kind === "agent" ? "agent" : "user",
        author: author ? cleanText(author).slice(0, 50) : null,
        assignee: assignee ? cleanText(assignee).slice(0, 50) : null,
        shared: Boolean(shared),
        ...readLinks(links),
        prefix: "- [] ",
      };
      const lines = this.insertTaskLine(this.renderLines(document), this.dropLine(document, target), renderTask(task));
      const next = await this.saveAndRead(lines);
      return { ...this.payload(next), todo: this.taskPayload(next, id) };
    });
  }

  update(id, changes) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id)) throw new Error("Invalid task.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      if (changes.text !== undefined) {
        const text = cleanText(changes.text);
        if (!text) throw new Error("Task text required.");
        task.text = text;
      }
      let destination = null;
      if (changes.folderId !== undefined) {
        const folder = document.folders.find((item) => item.id === changes.folderId);
        if (changes.folderId && changes.folderId !== ROOT_FOLDER && !folder) throw new Error("Folder not found.");
        destination = folder?.id || ROOT_FOLDER;
        task.projectId = folder ? folder.projectId : task.projectId;
      }
      if (changes.projectId !== undefined) {
        task.projectId = changes.projectId || null;
        // The project drives the folder: the task follows its project with no extra step.
        const projectFolder = task.projectId ? document.folders.find((item) => item.projectId === task.projectId) : null;
        if (projectFolder) destination = projectFolder.id;
        else if (changes.folderId === undefined && document.folders.some((item) => item.id === task.folderId && item.projectId)) destination = ROOT_FOLDER;
      }
      if (changes.dueDate !== undefined) {
        if (changes.dueDate && !validDate(changes.dueDate)) throw new Error("Invalid due date.");
        task.dueDate = changes.dueDate || null;
        task.reminderKey = null;
        // Another view moved only the due date before the start: the task starts on its due date.
        if (changes.startDate === undefined && task.startDate && task.dueDate && task.startDate > task.dueDate) task.startDate = task.dueDate;
      }
      if (changes.startDate !== undefined) {
        assertStartDate(changes.startDate, task.dueDate);
        if (changes.startDate) task.startDate = changes.startDate;
        else delete task.startDate;
      }
      if (changes.dueTime !== undefined) {
        if (changes.dueTime && !validTime(changes.dueTime)) throw new Error("Invalid due time.");
        task.dueTime = changes.dueTime || null;
      }
      if (!task.dueDate) task.dueTime = null;
      if (changes.priority !== undefined) {
        task.priority = ["high", "medium", "low"].includes(changes.priority) ? changes.priority : null;
      }
      if (changes.shared !== undefined) {
        task.shared = Boolean(changes.shared);
      }
      if (changes.assignee !== undefined) {
        task.assignee = changes.assignee ? cleanText(changes.assignee).slice(0, 50) : null;
      }
      if (changes.takenBy !== undefined) task.takenBy = changes.takenBy ? cleanText(changes.takenBy).slice(0, 50) : null;
      for (const [field, clean] of Object.entries(LINK_FIELDS)) {
        if (changes[field] === undefined) continue;
        if (changes[field] === null) {
          delete task[field];
          continue;
        }
        const value = clean(changes[field]);
        if (value !== null) task[field] = value;
      }
      let completedNow = false;
      if (changes.status !== undefined && validStatus(changes.status)) {
        const prevStatus = task.status;
        task.status = changes.status;
        if (task.status === "done") {
          delete task.proposal;
          task.completed = true;
          task.completedAt = task.completedAt || new Date().toISOString();
          task.reminderKey = null;
          completedNow = !task.completed || prevStatus !== "done";
        } else {
          task.completed = false;
          task.completedAt = null;
        }
      } else if (changes.completed !== undefined && changes.completed !== task.completed) {
        task.completed = changes.completed === true;
        task.status = task.completed ? "done" : "todo";
        task.completedAt = task.completed ? new Date().toISOString() : null;
        completedNow = task.completed;
      }
      if (task.completed) { task.reminderKey = null; delete task.proposal; }
      if (changes.comments !== undefined && Array.isArray(changes.comments)) {
        task.comments = changes.comments.filter((c) => c && typeof c.text === "string" && c.text.trim()).map((c) => ({
          id: typeof c.id === "string" && c.id ? c.id : newId("comment"),
          text: cleanCommentText(c.text),
          createdAt: validTimestamp(c.createdAt) ? c.createdAt : new Date().toISOString(),
          ...(typeof c.author === "string" && c.author ? { author: cleanText(c.author).slice(0, 50) } : {}),
          ...commentAuthorId(c, c.kind === "agent" || c.authorKind === "agent" ? "agent" : "user"),
          kind: c.kind === "agent" || c.authorKind === "agent" ? "agent" : "user",
        }));
      }
      // Any change counts as activity: the task rises in views sorted by recency.
      task.activityAt = new Date().toISOString();
      // Task checked off: it drops to the bottom of its folder, out of the working area.
      const targetFolder = destination || (completedNow ? task.folderId : null);
      if (!targetFolder) {
        await this.writeDocument(document);
        return { ...this.payload(document), todo: this.taskPayload(document, id) };
      }
      const lines = this.relocate(document, task, this.dropLine(document, targetFolder));
      const next = await this.saveAndRead(lines);
      return { ...this.payload(next), todo: this.taskPayload(next, id) };
    });
  }

  addComment(id, { text, author = null, authorId = null, kind = "user" }) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id)) throw new Error("Invalid task.");
      const clean = cleanCommentText(text);
      if (!clean) throw new Error("Comment text required.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      if (!Array.isArray(task.comments)) task.comments = [];
      const comment = {
        id: newId("comment"),
        text: clean,
        createdAt: new Date().toISOString(),
        ...(author ? { author: cleanText(author).slice(0, 50) } : {}),
        ...commentAuthorId({ authorId }, kind),
        kind: kind === "agent" ? "agent" : "user",
      };
      task.comments.push(comment);
      task.activityAt = comment.createdAt;
      await this.writeDocument(document);
      return { ...this.payload(document), todo: this.taskPayload(document, id), comment };
    });
  }

  removeComment(id, commentId) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id)) throw new Error("Invalid task.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      task.comments = (task.comments || []).filter((c) => c.id !== commentId);
      await this.writeDocument(document);
      return { ...this.payload(document), todo: this.taskPayload(document, id) };
    });
  }

  remove(id) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id)) throw new Error("Invalid task.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      const lines = this.renderLines(document);
      lines.splice(task.lineIndex, 1);
      return this.payload(await this.saveAndRead(lines));
    });
  }

  move(id, direction) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id) || !["up", "down", "top", "bottom"].includes(direction)) throw new Error("Invalid move.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      const siblings = this.folderTasks(document, task.folderId);
      const index = siblings.findIndex((item) => item.id === id);
      const targetLine = direction === "up" ? siblings[index - 1]?.lineIndex
        : direction === "down" ? (siblings[index + 1] ? siblings[index + 1].lineIndex + 1 : undefined)
        : direction === "top" ? siblings[0]?.lineIndex
        : siblings.at(-1).lineIndex + 1;
      if (targetLine === undefined || targetLine === task.lineIndex || targetLine === task.lineIndex + 1) return this.payload(document);
      return this.payload(await this.saveAndRead(this.relocate(document, task, targetLine)));
    });
  }

  // Drag and drop: the task lands just before another one, or at the end of the folder.
  placeBefore(id, beforeId = null) {
    return this.enqueue(async () => {
      if (!TODO_ID.test(id)) throw new Error("Invalid task.");
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task) throw new Error("Task not found.");
      const siblings = this.folderTasks(document, task.folderId);
      const reference = beforeId ? siblings.find((item) => item.id === beforeId) : null;
      if (beforeId && !reference) throw new Error("Target task not found.");
      const targetLine = reference ? reference.lineIndex : siblings.at(-1).lineIndex + 1;
      if (targetLine === task.lineIndex || targetLine === task.lineIndex + 1) return this.payload(document);
      return this.payload(await this.saveAndRead(this.relocate(document, task, targetLine)));
    });
  }

  reminders(now = new Date()) {
    return this.enqueue(async () => {
      if (now.getHours() < 9) return [];
      const document = await this.readDocument();
      if (document.dirty) await this.writeDocument(document);
      const today = localDate(now);
      const tomorrow = shiftDate(today, 1);
      const todos = this.payload(document).todos;
      return document.tasks.filter((task) => !task.completed && task.dueDate).flatMap((task) => {
        const kind = task.dueDate === tomorrow ? "tomorrow" : task.dueDate === today ? "today" : task.dueDate < today ? "overdue" : null;
        if (!kind) return [];
        const reminderKey = `${kind}:${today}`;
        return task.reminderKey === reminderKey ? [] : [{ ...todos.find((item) => item.id === task.id), kind, reminderKey }];
      });
    });
  }

  // Tickets: every task of these projects without a key gets the next PREFIX-n, oldest first, in one write.
  // Numbering inside the queue keeps keys unique; it is not activity, so activityAt stays as is.
  assignTicketKeys(prefixes = {}) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      let assigned = 0;
      for (const [projectId, prefix] of Object.entries(prefixes)) {
        if (!TICKET_KEY.test(`${prefix}-1`)) continue;
        const own = document.tasks.filter((task) => task.projectId === projectId);
        const missing = own.filter((task) => !task.key).sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
        if (!missing.length) continue;
        const pattern = new RegExp(`^${prefix}-(\\d+)$`);
        let next = document.tasks.reduce((max, task) => Math.max(max, Number(String(task.key || "").match(pattern)?.[1] || 0)), 0) + 1;
        for (const task of missing) {
          task.key = `${prefix}-${next}`;
          next += 1;
          assigned += 1;
        }
      }
      if (assigned) await this.writeDocument(document);
      return assigned;
    });
  }

  markReminded(id, reminderKey) {
    return this.enqueue(async () => {
      const document = await this.readDocument();
      const task = document.tasks.find((item) => item.id === id);
      if (!task || task.completed) return false;
      task.reminderKey = String(reminderKey).slice(0, 40);
      await this.writeDocument(document);
      return true;
    });
  }

  readRaw() {
    return this.enqueue(async () => {
      await this.ensureDirectory();
      const filePath = await this.resolvedFile();
      try {
        return await fs.readFile(filePath, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return "";
        throw error;
      }
    });
  }

  saveRaw(raw) {
    return this.enqueue(async () => {
      if (typeof raw !== "string") throw new Error("Markdown content required.");
      await this.ensureDirectory();
      await this.replaceFile(raw);
      return this.payload(await this.readDocument());
    });
  }
}

// apps/server/index.js and routes/shares.js import ROOT_FOLDER from here.
export { parseDocument, ROOT_FOLDER };
