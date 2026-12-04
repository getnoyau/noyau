// SPDX-License-Identifier: AGPL-3.0-only
// Thread ↔ PR links and watching: the server polls the PR and wakes the agent when it must act.
import fs from "node:fs/promises";
import path from "node:path";
import { feedbackMessage } from "../../packages/shared/git-feedback.js";
import { english } from "./english-text.js";
import { ghRunner, summarizeChecks } from "./git-hosting.js";

const MAX_FAILURES = 8;
const MAX_COMMENT_WAKES = 10;
const MAX_BACKOFF_MS = 30 * 60_000;
const MAX_RETRY_AFTER_MS = 60 * 60_000;
const WOKEN_KEEP = 60;

export class PrLinks {
  constructor({ file }) { this.file = file; this.data = null; this.saving = Promise.resolve(); }
  async load() {
    if (!this.data) this.data = await fs.readFile(this.file, "utf8").then((text) => JSON.parse(text), () => ({}));
    return this.data;
  }
  async save() {
    const snapshot = JSON.stringify(this.data, null, 2);
    this.saving = this.saving.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temp, snapshot);
      await fs.rename(temp, this.file);
    }).catch(() => {});
    return this.saving;
  }
  async list(sessionId) { return [...((await this.load())[sessionId] || [])]; }
  async link(sessionId, pr) {
    const data = await this.load();
    const list = data[sessionId] || (data[sessionId] = []);
    const found = list.find((item) => item.number === pr.number && (item.repo || null) === (pr.repo || null));
    const entry = found || { number: pr.number, repo: pr.repo || null, watch: false, linkedAt: new Date().toISOString(), events: [] };
    Object.assign(entry, { url: pr.url || entry.url || null, title: pr.title || entry.title || "", state: pr.state || entry.state || "OPEN" });
    if (pr.watch !== undefined) entry.watch = Boolean(pr.watch);
    if (!found) list.push(entry);
    await this.save();
    return entry;
  }
  async unlink(sessionId, prNumber) {
    const data = await this.load();
    data[sessionId] = (data[sessionId] || []).filter((item) => item.number !== Number(prNumber));
    if (!data[sessionId].length) delete data[sessionId];
    await this.save();
    return { unlinked: true };
  }
  async update(sessionId, prNumber, patch) {
    const data = await this.load();
    const entry = (data[sessionId] || []).find((item) => item.number === Number(prNumber));
    if (!entry) throw Object.assign(new Error("PR not linked to this thread."), { statusCode: 404 });
    Object.assign(entry, patch);
    await this.save();
    return entry;
  }
  async watched() {
    const data = await this.load();
    return Object.entries(data).flatMap(([sessionId, list]) => list.filter((item) => item.watch).map((item) => ({ sessionId, item })));
  }
  async forget(sessionIds) {
    const data = await this.load();
    let changed = false;
    for (const id of Object.keys(data)) if (!sessionIds.has(id)) { delete data[id]; changed = true; }
    if (changed) await this.save();
  }
}

export async function watchSnapshot(cwd, prNumber, { gh = ghRunner() } = {}) {
  const raw = JSON.parse(await gh(cwd, ["pr", "view", String(prNumber), "--json", "number,title,url,state,mergeable,statusCheckRollup,reviews,comments,headRefOid"]));
  return {
    number: raw.number, title: raw.title, url: raw.url, state: raw.state, mergeable: raw.mergeable, head: raw.headRefOid,
    checks: summarizeChecks(raw.statusCheckRollup),
    feedback: [
      ...(raw.reviews || []).map((review) => ({ kind: "review", author: review.author?.login, state: review.state, body: review.body || "", at: review.submittedAt })),
      ...(raw.comments || []).map((comment) => ({ kind: "comment", author: comment.author?.login, body: comment.body || "", at: comment.createdAt })),
    ],
  };
}

const excerpt = (text, size = 280) => { const clean = String(text || "").replace(/\s+/g, " ").trim(); return clean.length > size ? `${clean.slice(0, size)}…` : clean; };

const feedbackKey = (item) => (item.id ? `${item.kind}#${item.id}` : `${item.kind}|${item.author}|${item.at}`);

// What a wake was about, so the same failure, conflict or comment never wakes the agent twice (even after watch off/on).
function wakeKey(event, snap) {
  if (event.kind === "checks-failed") return `checks-failed:${snap.head || ""}:${event.checks.map((item) => item.name).sort().join(",")}`;
  if (event.kind === "checks-passed" || event.kind === "conflict") return `${event.kind}:${snap.head || ""}`;
  return event.kind;
}

export function dedupeEvents(events, snap, woken = []) {
  const done = new Set(woken);
  const keys = [];
  const kept = events.flatMap((event) => {
    if (event.kind === "feedback") {
      const items = event.items.filter((item) => !done.has(`feedback:${feedbackKey(item)}`));
      keys.push(...items.map((item) => `feedback:${feedbackKey(item)}`));
      return items.length ? [{ ...event, items }] : [];
    }
    const key = wakeKey(event, snap);
    if (done.has(key)) return [];
    keys.push(key);
    return [event];
  });
  return { events: kept, keys };
}

// Compares two snapshots and describes what deserves waking the agent.
export function watchEvents(before, after, viewer) {
  const events = [];
  // First snapshot: only what already requires action wakes the agent.
  if (!before) {
    if (after.state === "OPEN" && after.checks.state === "failed") events.push({ kind: "checks-failed", checks: after.checks.items.filter((item) => item.state === "failed") });
    if (after.state === "OPEN" && after.mergeable === "CONFLICTING") events.push({ kind: "conflict" });
    return events;
  }
  if (after.state !== before.state && ["MERGED", "CLOSED"].includes(after.state)) events.push({ kind: after.state === "MERGED" ? "merged" : "closed" });
  if (after.checks.state === "failed" && (before.checks.state !== "failed" || before.head !== after.head)) events.push({ kind: "checks-failed", checks: after.checks.items.filter((item) => item.state === "failed") });
  else if (after.checks.state === "passed" && before.checks.state !== "passed") events.push({ kind: "checks-passed", total: after.checks.total });
  if (after.mergeable === "CONFLICTING" && before.mergeable !== "CONFLICTING") events.push({ kind: "conflict" });
  const seen = new Set(before.feedback.map(feedbackKey));
  const fresh = after.feedback.filter((item) => !seen.has(feedbackKey(item)) && item.author !== viewer && (item.body.trim() || item.state === "CHANGES_REQUESTED" || item.state === "APPROVED"));
  if (fresh.length) events.push({ kind: "feedback", items: fresh });
  return events;
}

export function wakeMessage(pr, events) {
  const head = `Watching PR #${pr.number}${pr.title ? ` “${pr.title}”` : ""}:`;
  const lines = events.map((event) => {
    if (event.kind === "merged") return "- It was merged. Watching has stopped; no further action is needed unless requested.";
    if (event.kind === "closed") return "- It was closed without merging. Watching has stopped.";
    if (event.kind === "checks-failed") return `- Failed CI checks: ${event.checks.map((item) => item.name).join(", ")}. Read the logs (\`gh run view ${event.checks.find((item) => item.runId)?.runId || "<id>"} --log-failed\`), fix the failures, rerun the tests, commit and push.`;
    if (event.kind === "checks-passed") return `- All ${event.total} CI checks passed.`;
    if (event.kind === "conflict") return "- It conflicts with its base branch. Update your branch, resolve the conflicts, rerun the tests, commit and push.";
    if (event.kind === "feedback") return event.items.map((item) => `- ${item.kind === "review" ? `Review ${item.state === "CHANGES_REQUESTED" ? "(changes requested)" : item.state === "APPROVED" ? "(approved)" : ""}` : "Comment"} from @${item.author}: ${excerpt(item.body) || "(no text)"}`).join("\n");
    return "";
  }).filter(Boolean);
  const action = events.some((event) => event.kind === "feedback") ? "\nRead the full feedback with `gh pr view --comments`. Address relevant feedback, reply if needed, commit and push." : "";
  return `${head}\n${lines.join("\n")}${action}`;
}

/**
 * Wake message for a PR/MR read through a connected account. Logs and comments come from the repository: they are quoted as data,
 * in the same format as "Send to agent", never handed over as instructions.
 */
async function providerWakeMessage(remote, snap, events) {
  const mr = remote.kind === "gitlab";
  const ref = mr ? `MR !${snap.number}` : `PR #${snap.number}`;
  const lines = events.map((event) => {
    if (event.kind === "merged") return "- It was merged. Watching has stopped; no further action is needed unless requested.";
    if (event.kind === "closed") return "- It was closed without merging. Watching has stopped.";
    if (event.kind === "checks-failed") return `- Failed CI checks: ${event.checks.map((item) => item.name).join(", ")}.`;
    if (event.kind === "checks-passed") return `- All ${event.total} CI checks passed.`;
    if (event.kind === "conflict") return "- It conflicts with its base branch. Update your branch, resolve the conflicts, rerun the tests, commit and push.";
    if (event.kind === "feedback") return `- ${event.items.length > 1 ? `${event.items.length} new review comments` : "New review feedback"}.`;
    return "";
  }).filter(Boolean);
  const head = `Watching ${ref}${snap.title ? ` “${snap.title}”` : ""}:\n${lines.join("\n")}`;
  const failed = events.find((event) => event.kind === "checks-failed");
  const fresh = events.find((event) => event.kind === "feedback");
  if (!failed && !fresh) return head;
  const read = await remote.api.feedback(remote.repo, snap.number).catch(() => null);
  const known = new Set((read?.threads || []).flatMap((thread) => (thread.comments || []).map((comment) => comment.url)).filter(Boolean));
  const data = {
    provider: remote.kind, number: snap.number, title: snap.title, url: snap.url, head: read?.head || snap.headRef || "?", base: read?.base || snap.baseRef || "?",
    checks: { failed: failed ? read?.checks?.failed || failed.checks.map((item) => ({ name: item.name, workflow: item.workflow, url: item.url, log: "" })) : [] },
    threads: fresh ? read?.threads || [] : [],
    changesRequested: fresh ? read?.changesRequested || [] : [],
    comments: fresh ? fresh.items.filter((item) => !item.url || !known.has(item.url)).filter((item) => item.body.trim()).map((item) => ({ author: item.author, body: item.body })) : [],
  };
  const quoted = feedbackMessage(data, english);
  return quoted ? `${head}\n\n${quoted}` : head;
}

export class PrWatcher {
  // providerOf(sessionId): connected-account context of the session's project ({ kind, repo, login, api }), { denied } when its
  // account is gone, or null for the machine's gh.
  constructor({ links, cwdOf, notify, gh = ghRunner(), snapshot = watchSnapshot, viewer = async () => null, providerOf = async () => null, intervalMs = 120_000, now = () => Date.now() }) {
    Object.assign(this, { links, cwdOf, notify, gh, snapshot, viewer, providerOf, intervalMs, now });
    this.timer = null;
    this.running = null;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, this.intervalMs);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  async tick() {
    if (this.running) return this.running;
    this.running = (async () => {
      const viewer = await this.viewer().catch(() => null);
      for (const { sessionId, item } of await this.links.watched()) {
        // Backoff after a failure or a rate limit: the link waits for its own next slot.
        if (item.nextCheckAt && Date.parse(item.nextCheckAt) > this.now()) continue;
        await this.check(sessionId, item, viewer).catch(() => {});
      }
    })().finally(() => { this.running = null; });
    return this.running;
  }
  async check(sessionId, item, viewer) {
    const cwd = await this.cwdOf(sessionId);
    if (!cwd) return this.links.update(sessionId, item.number, { watch: false, stoppedReason: "thread not found" });
    const remote = await this.providerOf(sessionId).catch(() => null);
    if (remote?.denied) return this.links.update(sessionId, item.number, { watch: false, stoppedReason: "Git account unavailable" });
    let snap;
    try { snap = remote ? await remote.api.watchSnapshot(remote.repo, item.number) : await this.snapshot(cwd, item.number, { gh: this.gh }); }
    catch (error) { return this.failed(sessionId, item, error); }
    const found = watchEvents(item.snapshot, snap, viewer ?? remote?.login ?? null);
    const { events, keys } = dedupeEvents(found, snap, item.woken);
    const onlyComments = events.length > 0 && events.every((event) => event.kind === "feedback");
    const commentWakes = onlyComments ? (item.commentWakes || 0) + 1 : events.length ? 0 : item.commentWakes || 0;
    const ended = ["MERGED", "CLOSED"].includes(snap.state);
    const tooChatty = commentWakes >= MAX_COMMENT_WAKES;
    const patch = {
      snapshot: snap, failures: 0, rateLimited: 0, nextCheckAt: null, lastError: null, checkedAt: new Date(this.now()).toISOString(), commentWakes,
      woken: [...keys, ...(item.woken || [])].slice(0, WOKEN_KEEP),
      title: snap.title, url: snap.url, state: snap.state,
      events: [...events.map((event) => ({ kind: event.kind, at: new Date(this.now()).toISOString() })), ...(item.events || [])].slice(0, 20),
      ...(ended ? { watch: false, stoppedReason: snap.state === "MERGED" ? "merged" : "closed" } : tooChatty ? { watch: false, stoppedReason: "too many comments in a row" } : {}),
    };
    await this.links.update(sessionId, item.number, patch);
    if (events.length) await this.notify(sessionId, remote ? await providerWakeMessage(remote, snap, events) : wakeMessage(snap, events));
    return events;
  }

  // Exponential backoff; a rate limit waits at least what the host asked and does not count toward stopping the watch.
  failed(sessionId, item, error) {
    const limited = error.statusCode === 429 || Boolean(error.rateLimited);
    const failures = (item.failures || 0) + (limited ? 0 : 1);
    const attempt = limited ? (item.rateLimited || 0) + 1 : failures;
    const delay = Math.max(Math.min(MAX_BACKOFF_MS, this.intervalMs * 2 ** (attempt - 1)), Math.min(MAX_RETRY_AFTER_MS, error.retryAfterMs || 0));
    return this.links.update(sessionId, item.number, {
      failures, rateLimited: limited ? attempt : 0, lastError: error.message, nextCheckAt: new Date(this.now() + delay).toISOString(),
      ...(failures >= MAX_FAILURES ? { watch: false, stoppedReason: "could not read" } : {}),
    });
  }
}
