// SPDX-License-Identifier: AGPL-3.0-only
// Plans: proposes the parts of a request, dispatches one board task and one agent per part in dependency order,
// follows them until they land, re-plans a failed part once on another engine, and paces overnight series to quotas.
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";
import { PLANNER_PROMPT, blockedParts, heuristicSplit, normalizeParts, parseModelPlan, partPrompt, withSuggestedEngines } from "./orchestrator-plan.js";
import { PACING, engineCapacity, paceDecision, planSummary, validClock, windowBounds } from "./orchestrator-pacing.js";

const MAX_PLANS = 50;
const MAX_EVENTS = 40;
const MAX_ATTEMPTS = 2;
const REQUEST_CHARS = 8000;
const PLANNER_TIMEOUT_MS = 20_000;
const LIVE = ["running", "waiting", "paused", "attention"];
const fail = (message, statusCode = 400, code = null) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const clean = (value, max) => String(value ?? "").trim().slice(0, max);

export function normalizeSchedule(input = {}) {
  const mode = input.mode === "window" ? "window" : "now";
  const schedule = {
    mode,
    maxParallel: Math.max(1, Math.min(PACING.maxParallel, Math.round(Number(input.maxParallel)) || 2)),
    allowFallback: input.allowFallback !== false,
    autonomous: Boolean(input.autonomous),
  };
  if (mode === "window") {
    if (!validClock(input.start) || !validClock(input.end) || input.start === input.end) throw fail("Invalid time window (HH:MM to HH:MM).", 400, "plan-window-invalid");
    Object.assign(schedule, { start: input.start, end: input.end });
  }
  return schedule;
}

export class PlanService {
  constructor({ file, planner = null, engines, quotas, tasks, threads, notify = async () => {}, now = () => Date.now(), log = console }) {
    this.store = new SessionStore(file);
    Object.assign(this, { planner, engines, quotas, tasks, threads, notify, now, log });
    this.ticking = null;
  }

  async load() { await this.store.load(); }

  start(intervalMs = 60_000) {
    this.stop();
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[plans] ${error.message}`)); }, intervalMs);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  owned(profileId, id) {
    const plan = this.store.get(id);
    if (!plan || plan.profileId !== profileId) throw fail("Plan not found.", 404);
    return plan;
  }

  list(profileId) {
    return Object.values(this.store.all()).filter((plan) => plan.profileId === profileId).sort((a, b) => b.createdAt - a.createdAt);
  }

  async save(plan) {
    plan.updatedAt = this.now();
    await this.store.set(plan.id, plan);
    return plan;
  }

  event(plan, text, extra = {}) {
    plan.events = [...(plan.events || []), { at: this.now(), text, ...extra }].slice(-MAX_EVENTS);
  }

  // The local model splits the request when it can; otherwise bullets and sentences do. Engines are suggested from quota.
  async propose(profileId, { text, projectId = null, title = null }) {
    const request = clean(text, REQUEST_CHARS);
    if (!request) throw fail("Describe the job to plan.", 400, "plan-request-required");
    if (this.list(profileId).length >= MAX_PLANS) throw fail("Too many plans: delete old ones first.", 409, "plan-limit");
    let parts = null;
    let source = "heuristic";
    if (this.planner) {
      let timer;
      const reply = await Promise.race([
        this.planner([{ role: "system", content: PLANNER_PROMPT }, { role: "user", content: request }]),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), PLANNER_TIMEOUT_MS); }),
      ]).catch(() => null).finally(() => clearTimeout(timer));
      parts = parseModelPlan(reply);
      if (parts) source = "model";
    }
    if (!parts?.length) parts = heuristicSplit(request);
    if (!parts.length) parts = [{ title: request.slice(0, 70), scope: request, dependsOn: [] }];
    const engines = await this.engines(profileId);
    parts = withSuggestedEngines(normalizeParts(parts), engines);
    const plan = {
      id: `plan-${crypto.randomBytes(6).toString("hex")}`, profileId, projectId: projectId || null,
      title: clean(title, 120) || parts[0].title, request, source, state: "draft",
      parts: parts.map((part) => ({ ...part, state: "pending", todoId: null, sessionId: null, attempts: 0, startedAt: null, finishedAt: null, error: null, history: [] })),
      schedule: { mode: "now", maxParallel: 2, allowFallback: true, autonomous: false },
      createdAt: this.now(), events: [], pauses: [], summaries: [],
    };
    this.event(plan, "proposed", { source });
    return this.save(plan);
  }

  // Draft: anything. Live plan: only parts not started yet, and new parts.
  async update(profileId, id, changes = {}) {
    const plan = this.owned(profileId, id);
    if (["done", "cancelled"].includes(plan.state)) throw fail("This plan is finished.", 409, "plan-finished");
    if (changes.title !== undefined) plan.title = clean(changes.title, 120) || plan.title;
    if (changes.projectId !== undefined && plan.state === "draft") plan.projectId = changes.projectId || null;
    if (changes.schedule !== undefined) plan.schedule = normalizeSchedule(changes.schedule);
    if (changes.parts !== undefined) {
      const before = new Map(plan.parts.map((part) => [part.id, part]));
      const edited = normalizeParts(changes.parts);
      for (const part of before.values()) {
        if (part.state !== "pending" && !edited.some((item) => item.id === part.id)) throw fail(`“${part.title}” has started: it cannot be removed.`, 409, "plan-part-started");
      }
      plan.parts = edited.map((part) => {
        const known = before.get(part.id);
        if (!known) return { ...part, state: "pending", todoId: null, sessionId: null, attempts: 0, startedAt: null, finishedAt: null, error: null, history: [] };
        if (known.state !== "pending") return known;
        return { ...known, title: part.title, scope: part.scope, dependsOn: part.dependsOn, engine: part.engine, model: part.model };
      });
      normalizeParts(plan.parts, { keepState: true });
    }
    return this.save(plan);
  }

  async launch(profileId, id, { schedule } = {}) {
    const plan = this.owned(profileId, id);
    if (plan.state !== "draft") throw fail("This plan was already launched.", 409, "plan-launched");
    if (schedule) plan.schedule = normalizeSchedule(schedule);
    if (plan.parts.some((part) => !part.engine)) throw fail("Pick an engine for each part.", 400, "plan-engine-missing");
    plan.state = "running";
    plan.launchedAt = this.now();
    this.event(plan, plan.schedule.mode === "window" ? "scheduled" : "launched");
    await this.save(plan);
    await this.advance(plan);
    return this.store.get(id);
  }

  async setPaused(profileId, id, paused) {
    const plan = this.owned(profileId, id);
    if (!LIVE.includes(plan.state)) throw fail("This plan is not running.", 409, "plan-not-running");
    if (paused) { plan.state = "paused"; plan.pauseReason = "manual"; plan.resumeAt = null; }
    else { plan.state = "running"; plan.pauseReason = null; plan.resumeAt = null; }
    this.event(plan, paused ? "paused" : "resumed");
    await this.save(plan);
    if (!paused) await this.advance(plan);
    return this.store.get(id);
  }

  // Re-plan of a failed part: new scope or engine, then it waits its turn again.
  async retryPart(profileId, id, partId, changes = {}) {
    const plan = this.owned(profileId, id);
    const part = plan.parts.find((item) => item.id === partId);
    if (!part) throw fail("Part not found.", 404);
    if (!["failed", "skipped"].includes(part.state)) throw fail("Only a failed part can be re-planned.", 409, "plan-part-not-failed");
    if (changes.scope !== undefined) part.scope = clean(changes.scope, 4000) || part.scope;
    if (changes.engine !== undefined) part.engine = clean(changes.engine, 40) || part.engine;
    if (changes.model !== undefined) part.model = clean(changes.model, 80) || null;
    Object.assign(part, { state: "pending", sessionId: null, attempts: 0, replanned: null, error: null, errorCode: null });
    part.history = [...part.history, { at: this.now(), event: "replanned", engine: part.engine }].slice(-10);
    if (["attention", "done"].includes(plan.state)) Object.assign(plan, { state: "running", finishedNotified: null, attentionNotified: false });
    this.event(plan, "replanned", { partId });
    await this.save(plan);
    await this.advance(plan);
    return this.store.get(id);
  }

  async cancel(profileId, id) {
    const plan = this.owned(profileId, id);
    if (plan.state === "draft") { await this.store.remove(id); return { removed: true }; }
    plan.state = "cancelled";
    for (const part of plan.parts) if (part.state === "pending") part.state = "skipped";
    this.event(plan, "cancelled");
    await this.save(plan);
    return { plan };
  }

  async remove(profileId, id) {
    const plan = this.owned(profileId, id);
    if (LIVE.includes(plan.state)) throw fail("Cancel the plan before deleting it.", 409, "plan-live");
    await this.store.remove(id);
    return { removed: true };
  }

  tick() {
    if (!this.ticking) {
      this.ticking = (async () => {
        for (const plan of Object.values(this.store.all())) {
          if (!LIVE.includes(plan.state)) continue;
          await this.advance(plan).catch((error) => this.log.warn?.(`[plans] ${plan.id}: ${error.message}`));
        }
      })().finally(() => { this.ticking = null; });
    }
    return this.ticking;
  }

  // Reads the board task and agent of each active part: done, in review, or failed when its agent stopped first.
  async sync(plan) {
    let changed = false;
    for (const part of plan.parts) {
      if (!["running", "review"].includes(part.state)) continue;
      const todo = part.todoId ? await this.tasks.get(plan.profileId, part.todoId).catch(() => undefined) : null;
      if (todo === undefined) continue;
      let next = part.state;
      let error = null;
      let errorCode = null;
      if (!todo) { next = "skipped"; error = "Its board task was deleted."; errorCode = "task-deleted"; }
      else if (todo.completed || todo.status === "done") next = "done";
      else if (todo.status === "review" || todo.inReview) next = "review";
      else if (part.sessionId) {
        const status = await this.threads.state(part.sessionId).catch(() => null);
        if (status?.state === "stopped") { next = "failed"; error = "Its agent stopped before finishing."; errorCode = "agent-stopped"; }
        else next = "running";
      }
      if (todo?.branch) part.branch = todo.branch;
      if (todo?.pr) part.pr = todo.pr;
      if (next !== part.state) {
        part.state = next;
        if (["done", "failed", "skipped"].includes(next)) part.finishedAt = this.now();
        if (error) Object.assign(part, { error, errorCode });
        part.history = [...part.history, { at: this.now(), event: next }].slice(-10);
        this.event(plan, next, { partId: part.id });
        changed = true;
      }
    }
    return changed;
  }

  // A failed part gets one more attempt on the roomiest other engine, with the failure in its instructions.
  replanFailures(plan, capacities) {
    let stuck = false;
    for (const part of plan.parts) {
      if (part.state !== "failed" || part.replanned === part.attempts) continue;
      if (part.attempts >= MAX_ATTEMPTS) { stuck = true; continue; }
      const other = Object.values(capacities).filter((item) => item.available && item.engine !== part.engine).sort((a, b) => (b.remainingPercent ?? 50) - (a.remainingPercent ?? 50))[0];
      const engine = plan.schedule.allowFallback !== false && other ? other.engine : part.engine;
      part.history = [...part.history, { at: this.now(), event: "replanned", from: part.engine, engine }].slice(-10);
      if (engine !== part.engine) part.model = null;
      Object.assign(part, { state: "pending", sessionId: null, engine, replanned: part.attempts });
      this.event(plan, "auto-replanned", { partId: part.id, engine });
    }
    return stuck || plan.parts.some((part) => part.state === "failed");
  }

  async capacities(profileId) {
    const quotas = await this.quotas(profileId);
    const engines = await this.engines(profileId);
    const now = this.now();
    return Object.fromEntries(engines.filter((engine) => engine.installed !== false).map((engine) => {
      const capacity = engineCapacity(quotas, engine.id, { now });
      if (engine.id === "antigravity") capacity.pools = Object.fromEntries(["gemini", "claude"].map((model) => [model, engineCapacity(quotas, engine.id, { now, model })]));
      return [engine.id, capacity];
    }));
  }

  async advance(plan) {
    await this.sync(plan);
    const now = this.now();
    if (plan.state === "paused" && plan.pauseReason === "manual") return this.save(plan);
    if (["paused", "waiting"].includes(plan.state) && plan.resumeAt && plan.resumeAt > now) return this.save(plan);
    const capacities = await this.capacities(plan.profileId);
    const failing = this.replanFailures(plan, capacities);
    const decision = paceDecision({ plan, now, capacities });
    if (plan.schedule.mode === "window") await this.closeWindow(plan, now);
    if (decision.action === "finish") return this.finish(plan, failing);
    if (decision.action === "wait") {
      plan.state = "waiting"; plan.resumeAt = decision.resumeAt; plan.pauseReason = decision.reason;
      return this.save(plan);
    }
    if (decision.action === "pause") {
      if (plan.state !== "paused" || plan.pauseReason !== "quota") {
        plan.pauses = [...(plan.pauses || []), { at: now, reason: "quota", resumeAt: decision.resumeAt }].slice(-20);
        this.event(plan, "quota-paused", { resumeAt: decision.resumeAt });
      }
      plan.state = "paused"; plan.pauseReason = "quota"; plan.resumeAt = decision.resumeAt;
      return this.save(plan);
    }
    if (plan.state === "paused" && plan.pauseReason === "quota") this.event(plan, "quota-resumed");
    plan.state = "running";
    plan.pauseReason = null; plan.resumeAt = null;
    if (plan.schedule.mode === "window" && !plan.windowOpenedAt) plan.windowOpenedAt = now;
    for (const item of decision.launch) await this.launchPart(plan, plan.parts.find((part) => part.id === item.partId), item);
    // Other parts go on; the person hears once that one part needs them.
    if (failing && blockedParts(plan.parts).size && !plan.attentionNotified) {
      plan.attentionNotified = true;
      await this.notify(plan.profileId, { kind: "attention", plan }).catch(() => {});
    }
    return this.save(plan);
  }

  async launchPart(plan, part, { engine, model, fallback }) {
    const now = this.now();
    try {
      if (!part.todoId) {
        const todo = await this.tasks.create(plan.profileId, { text: part.title, projectId: plan.projectId });
        part.todoId = todo.id;
      }
      if (fallback) part.history = [...part.history, { at: now, event: "fallback", from: part.engine, engine }].slice(-10);
      part.engine = engine;
      part.model = model || null;
      const { thread } = await this.threads.start(plan.profileId, {
        prompt: partPrompt(plan, part), project: plan.projectId, name: `${plan.title} · ${part.title}`.slice(0, 80),
        assistant: engine, model: part.model, worktree: Boolean(plan.projectId), yolo: plan.schedule.autonomous ? true : null, callerName: "Plan", full: true,
      });
      part.sessionId = thread.sessionId || thread.id;
      await this.tasks.start(plan.profileId, part.todoId, part.sessionId).catch((error) => this.log.warn?.(`[plans] task link: ${error.message}`));
      Object.assign(part, { state: "running", startedAt: now, finishedAt: null, attempts: part.attempts + 1 });
      part.history = [...part.history, { at: now, event: "started", engine }].slice(-10);
      plan.lastLaunchAt = new Date(now).toISOString();
      this.event(plan, "part-started", { partId: part.id, engine });
    } catch (error) {
      Object.assign(part, { state: "failed", error: clean(error.message, 300), errorCode: "launch-failed", finishedAt: now, attempts: part.attempts + 1 });
      this.event(plan, "failed", { partId: part.id });
    }
  }

  // When an overnight window closes: one morning summary for that night.
  async closeWindow(plan, now) {
    if (!plan.windowOpenedAt) return;
    const bounds = windowBounds(plan.schedule, plan.windowOpenedAt);
    if (!bounds || now < bounds.endAt) return;
    plan.windowOpenedAt = null;
    await this.summarize(plan, "morning");
  }

  async summarize(plan, kind) {
    const summary = { kind, ...planSummary(plan, this.now()) };
    plan.summaries = [...(plan.summaries || []), summary].slice(-10);
    await this.notify(plan.profileId, { kind, plan, summary }).catch(() => {});
    return summary;
  }

  async finish(plan, failing) {
    const done = plan.parts.every((part) => part.state === "done");
    plan.state = done ? "done" : failing ? "attention" : "done";
    plan.resumeAt = null; plan.pauseReason = null;
    if (!plan.finishedNotified || plan.finishedNotified !== plan.state) {
      plan.finishedNotified = plan.state;
      plan.windowOpenedAt = null;
      this.event(plan, plan.state === "done" ? "finished" : "needs-attention");
      await this.summarize(plan, plan.state === "done" ? "finished" : "attention");
    }
    return this.save(plan);
  }
}
