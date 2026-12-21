// SPDX-License-Identifier: AGPL-3.0-only
// Task lifecycle: a task is tied to the agent session, branch and PR that carry it, and its status follows those signals.
// Conservative by design: nothing is ever deleted, "done" needs a merged PR or a reported commit on the default branch,
// anything weaker only becomes a proposal the founder accepts or dismisses.
import { slugify } from "./project-config.js";
import { taskStatuses } from "./board-service.js";
import { git, listTurns, repoState, workingTree } from "./git-review.js";

const DAY_MS = 24 * 3600 * 1000;
const STOP_WORDS = new Set(("le la les un une des du de d l au aux et ou en dans sur sous pour par avec sans ce cet cette ces son sa ses leur leurs mon ma mes ton ta tes qui que quoi est sont etre faire fait plus moins tout tous toute toutes "
  + "the a an of to in on for with without and or is are be do does this that these those it its from by at as").split(" "));

export const isOpen = (todo) => Boolean(todo) && todo.status !== "done" && !todo.completed;

// Accents, case and punctuation removed, stop words dropped, plural "s"/"x" trimmed: close wordings compare equal.
export function titleTokens(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map((word) => (word.length > 4 ? word.replace(/(?:es|s|x)$/, "") : word));
}

// Dice coefficient on token sets (0..1).
export function similarity(left, right) {
  const a = new Set(titleTokens(left));
  const b = new Set(titleTokens(right));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/** Best open task of the same project whose title is close enough to `text`; null otherwise. */
export function findDuplicate(text, todos, { projectId = null, threshold = 0.72, exclude = null } = {}) {
  let best = null;
  for (const todo of todos || []) {
    if (!isOpen(todo) || todo.id === exclude || (todo.projectId || null) !== (projectId || null)) continue;
    const score = similarity(text, todo.text);
    if (score >= threshold && (!best || score > best.score)) best = { todo, score };
  }
  return best ? { ...best.todo, similarity: Math.round(best.score * 100) / 100 } : null;
}

const lastActivity = (todo) => Math.max(Date.parse(todo.activityAt || "") || 0, Date.parse(todo.createdAt || "") || 0, ...(todo.comments || []).map((comment) => Date.parse(comment.createdAt || "") || 0));

/** Open tasks idle for `staleDays` or more get `stale: true` and `idleDays`; 0 turns the flag off. */
export function decorateStale(todos, { staleDays = 14, now = Date.now() } = {}) {
  return (todos || []).map((todo) => {
    const at = lastActivity(todo);
    if (!staleDays || !isOpen(todo) || !at) return todo;
    const idleDays = Math.floor((now - at) / DAY_MS);
    return idleDays >= staleDays ? { ...todo, stale: true, idleDays } : todo;
  });
}

// Ticket prefix from the project name: "Noyau" -> "NOY", "Mon App Web" -> "MAW".
export function projectPrefix(name) {
  const words = String(name || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const prefix = words.length >= 2 ? words.map((word) => word[0]).join("").slice(0, 4) : (words[0] || "TASK").slice(0, 3);
  return /^[A-Z]/.test(prefix) ? prefix : `T${prefix}`.slice(0, 4);
}

export const validPrefix = (value) => /^[A-Z][A-Z0-9]{0,9}$/.test(String(value || ""));

export function nextKeyNumber(todos, prefix) {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  return Math.max(0, ...(todos || []).map((todo) => Number(String(todo.key || "").match(pattern)?.[1] || 0))) + 1;
}

export const ticketBranch = (key, text) => [key, slugify(text, 40)].filter(Boolean).join("-");

export function keyFromBranch(branch) {
  return String(branch || "").match(/(?:^|[/_-])([A-Za-z][A-Za-z0-9]{0,9}-\d{1,6})(?=$|[/_-])/)?.[1]?.toUpperCase() || null;
}

// Founder prompts carry a type in triage ("bug" / "evolution"); tickets use bug / feature / chore.
export const ticketType = (triageType) => (triageType === "bug" ? "bug" : triageType === "chore" ? "chore" : "feature");

const ACTOR = { author: "Noyau", kind: "agent" };

/** What changed in `cwd` since the session's last turn snapshot (taken when the prompt was sent); null when unknown. */
export async function gitTurnChanges(cwd, sessionId) {
  const state = await repoState(cwd);
  if (!state.repo) return null;
  const last = (await listTurns(state.top, sessionId)).at(-1);
  if (!last) return null;
  const [tree, start] = await Promise.all([workingTree(state.top), git(state.top, ["rev-parse", `${last.commit}^{tree}`, `${last.commit}^@`], { allowFail: true })]);
  const [startTree, startHead] = String(start || "").trim().split("\n");
  if (!startTree) return null;
  const files = tree === startTree ? 0 : (await git(state.top, ["diff", "--name-only", startTree, tree], { allowFail: true }) || "").split("\n").filter(Boolean).length;
  const commits = startHead && state.head && startHead !== state.head ? Number((await git(state.top, ["rev-list", "--count", `${startHead}..${state.head}`], { allowFail: true }))?.trim()) || 0 : 0;
  return { changed: files > 0, files, branch: state.onBase ? null : state.branch, head: state.head, commits };
}

/**
 * Lifecycle engine. Every dependency is injected so it runs the same against the real server or a test double:
 * - lists(): [{ profileId, service }] task lists to scan (each a TodoService)
 * - settings(profileId): { columns, autoClose } of the list owner's board
 * - turnChanges(sessionId, session): { changed, files, branch, head, commits } or null when unknown
 * - landed({ sessionId, projectId, commit }): true once the commit is on the remote default branch
 * - prState({ sessionId, projectId, pr, branch }): "OPEN" | "DRAFT" | "MERGED" | "CLOSED" | null
 * - prForBranch({ sessionId, projectId, branch }): { number, url, state, provider } | null
 * - onReview({ profileId, service, todo, session }): a task in review got new changes (second-model review); not awaited
 */
export class TaskLifecycle {
  constructor({ lists, settings, statusFor = taskStatuses, turnChanges = async () => null, landed = async () => false, prState = async () => null, prForBranch = async () => null, onReview = null, maxChecks = 30, log = () => {} }) {
    Object.assign(this, { lists, settings, statusFor, turnChanges, landed, prState, prForBranch, onReview, maxChecks, log });
    this.running = null;
  }

  async linked(sessionId) {
    const found = [];
    for (const { profileId, service } of await this.lists()) {
      for (const todo of (await service.list()).todos) if (todo.sessionId === sessionId && isOpen(todo)) found.push({ profileId, service, todo });
    }
    return found;
  }

  async statuses(profileId) {
    return this.statusFor(await this.settings(profileId));
  }

  // The founder's request reached this agent: the task is now worked on by that session.
  async take(service, profileId, todo, sessionId, { branch = null } = {}) {
    const { doing } = await this.statuses(profileId);
    const changes = { sessionId };
    if (branch) changes.branch = branch;
    if (doing && ["todo", "review"].includes(todo.status)) changes.status = doing;
    return service.update(todo.id, changes);
  }

  /** End of an agent turn: linked in-progress tasks with git changes move to review, with what changed as evidence. */
  async onTurnEnd(sessionId, session = null) {
    const linked = await this.linked(sessionId);
    if (!linked.length) return [];
    const changes = await this.turnChanges(sessionId, session).catch(() => null);
    const moved = [];
    for (const { profileId, service, todo } of linked) {
      const { doing, review } = await this.statuses(profileId);
      const patch = {};
      if (changes?.branch && changes.branch !== todo.branch) patch.branch = changes.branch;
      if (changes?.commits && changes.head) patch.commit = changes.head;
      if (changes?.changed && review && todo.status === (doing || "todo") && review !== todo.status) patch.status = review;
      if (changes?.changed && review && (patch.status || todo.status) === review) this.requestReview({ profileId, service, todo: { ...todo, ...patch }, session: { ...session, id: sessionId } });
      if (!Object.keys(patch).length) continue;
      if (patch.status) {
        const where = [changes.files ? `${changes.files} file${changes.files === 1 ? "" : "s"} changed` : "changes", changes.branch ? `branch ${changes.branch}` : null, patch.commit ? `commit ${patch.commit.slice(0, 7)}` : null].filter(Boolean).join(" · ");
        await service.addComment(todo.id, { text: `Fin de tour : ${where}.`, ...ACTOR });
      }
      await service.update(todo.id, patch);
      moved.push({ id: todo.id, ...patch });
    }
    return moved;
  }

  requestReview(event) {
    if (!this.onReview) return;
    Promise.resolve().then(() => this.onReview(event)).catch((error) => this.log(`Task review ${event.todo.id}: ${error.message}`));
  }

  /** A PR/MR was opened or linked for this session: its tasks carry it and wait for review. */
  async onPrLinked(sessionId, pr) {
    const moved = [];
    for (const { profileId, service, todo } of await this.linked(sessionId)) {
      const { doing, review } = await this.statuses(profileId);
      const patch = { pr: { number: pr.number, url: pr.url, state: pr.state || "OPEN", provider: pr.provider } };
      if ((todo.status === "todo" || todo.status === doing) && review === "review") patch.status = review;
      await service.update(todo.id, patch);
      if (!todo.pr || todo.pr.number !== pr.number) await service.addComment(todo.id, { text: `PR #${pr.number} linked${pr.url ? `: ${pr.url}` : ""}.`, ...ACTOR });
      moved.push({ id: todo.id, ...patch });
    }
    return moved;
  }

  /** A watched PR changed state (merged, closed): tasks carrying it follow. */
  async onPrState(sessionId, prNumber, state) {
    const changed = [];
    for (const { profileId, service } of await this.lists()) {
      for (const todo of (await service.list()).todos) {
        if (!isOpen(todo) || todo.pr?.number !== Number(prNumber) || (todo.sessionId && todo.sessionId !== sessionId)) continue;
        changed.push(await this.applyPrState(service, profileId, todo, state));
      }
    }
    return changed.filter(Boolean);
  }

  async applyPrState(service, profileId, todo, state) {
    if (!state || state === todo.pr?.state) return null;
    const { autoClose } = await this.settings(profileId);
    const patch = { pr: { ...todo.pr, state } };
    if (state === "MERGED" && autoClose !== "off") {
      patch.status = "done";
      await service.addComment(todo.id, { text: `PR #${todo.pr.number} merged: task done.`, ...ACTOR });
    } else if (state === "MERGED") {
      patch.proposal = { kind: "done", evidence: `PR #${todo.pr.number} merged`, by: "Noyau" };
    } else if (state === "CLOSED") {
      await service.addComment(todo.id, { text: `PR #${todo.pr.number} closed without merging: the task stays open.`, ...ACTOR });
    }
    await service.update(todo.id, patch);
    return { id: todo.id, ...patch };
  }

  /** Periodic pass: PR state of open tasks, PR of ticket branches, reported commits that reached the default branch. */
  reconcile() {
    if (this.running) return this.running;
    this.running = this.pass().finally(() => { this.running = null; });
    return this.running;
  }

  async pass() {
    const changed = [];
    let checks = 0;
    for (const { profileId, service } of await this.lists()) {
      const { autoClose } = await this.settings(profileId);
      for (const todo of (await service.list()).todos) {
        if (!isOpen(todo) || checks >= this.maxChecks) continue;
        const where = { sessionId: todo.sessionId || null, projectId: todo.projectId || null, branch: todo.branch || null };
        try {
          if (todo.pr && ["OPEN", "DRAFT"].includes(todo.pr.state)) {
            checks += 1;
            const state = await this.prState({ ...where, pr: todo.pr });
            const result = await this.applyPrState(service, profileId, todo, state);
            if (result) changed.push(result);
          } else if (!todo.pr && todo.branch && todo.key) {
            checks += 1;
            const pr = await this.prForBranch(where);
            if (pr) {
              const { review } = await this.statuses(profileId);
              await service.update(todo.id, { pr, ...(todo.status !== review && review === "review" ? { status: review } : {}) });
              await service.addComment(todo.id, { text: `PR #${pr.number} found on branch ${todo.branch}.`, ...ACTOR });
              changed.push({ id: todo.id, pr });
            }
          } else if (todo.commit && todo.status === "review" && !todo.pr) {
            checks += 1;
            if (await this.landed({ ...where, commit: todo.commit })) {
              if (autoClose !== "off") {
                await service.addComment(todo.id, { text: `Commit ${todo.commit.slice(0, 7)} is on the default branch: task done.`, ...ACTOR });
                await service.update(todo.id, { status: "done" });
                changed.push({ id: todo.id, status: "done" });
              } else if (!todo.proposal) {
                await service.update(todo.id, { proposal: { kind: "done", evidence: `Commit ${todo.commit.slice(0, 7)} shipped`, by: "Noyau" } });
                changed.push({ id: todo.id, proposal: true });
              }
            }
          }
        } catch (error) {
          this.log(`Cycle de vie ${todo.id}: ${error.message}`);
        }
      }
    }
    return changed;
  }
}
