// SPDX-License-Identifier: AGPL-3.0-only
// What a switch of engine needs to be undone or finished, on disk from before the old engine is stopped until the new one
// has started: a failed launch or a server stopped halfway never leaves an agent without its conversation.
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { logEvent } from "../observability.js";

const FILE = /^(noyau-[a-zA-Z0-9_-]{1,120})\.json$/;
const MAX_CONTEXT_EVENTS = 30;
// An engine can show its interface, then stop when its sign-in is refused: it has started once it lasted this long.
const SETTLE_MS = 15_000;
const POLL_MS = 1000;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

const threadOf = (metadata) => (metadata.assistant === "codex" ? metadata.threadId : metadata.assistant === "antigravity" ? metadata.conversationId : metadata.agentSessionId) || null;

export class SwitchJournal {
  constructor({ directory, store, tmux, onRollback = async () => {}, settleMs = SETTLE_MS, pollMs = POLL_MS }) {
    Object.assign(this, { directory, store, tmux, onRollback, settleMs, pollMs });
  }

  file(id) { return path.join(this.directory, `${id}.json`); }

  async panePid(id) {
    const { stdout = "" } = await this.tmux.run(["display-message", "-p", "-t", `=${id}:0.0`, "#{pane_pid}"]).catch(() => ({})) || {};
    return stdout.trim() || null;
  }

  /** metadata, history: the agent as it was. target: the engine it moves to. */
  async begin(id, { metadata, history, target }) {
    const record = { id, stage: "prepared", at: new Date().toISOString(), target, metadata, history, panePid: await this.panePid(id) };
    await this.write(record);
    return record;
  }

  // update: what the switch adds once the new engine is recorded (displayed history, event of the thread).
  async planned(record, update) { Object.assign(record, { update }); await this.write(record); }

  async committed(record) { record.stage = "committed"; await this.write(record); }

  write(record) { return writeJsonAtomic(this.file(record.id), record, { space: 0, dirMode: 0o700 }); }

  end(id) { return fs.rm(this.file(id), { force: true }); }

  /** The launch threw. The old engine goes on if it was not touched yet, and is started again otherwise. */
  async failed(record, error) {
    if (await this.panePid(record.id) !== record.panePid) await this.rollback(record, error.message);
    await this.end(record.id);
  }

  /** Follows the first seconds of the new engine, without holding up the request that asked for the switch. */
  async watch(record, switchedAt) {
    try {
      const outcome = await this.tmux.launchOutcome?.(record.id);
      const reason = outcome?.failed ? outcome.error : await this.lostWhileStarting(record, switchedAt);
      if (reason && this.isCurrent(record.id, switchedAt)) await this.rollback(record, reason);
    } catch (error) {
      logEvent("error", "agent_switch_rollback_failed", { sessionId: record.id, message: error.message });
    } finally {
      await this.end(record.id).catch(() => {});
    }
  }

  // Stopped by a person, or switched again since: nothing to undo.
  isCurrent(id, switchedAt) {
    const entry = this.store.get(id);
    return Boolean(entry && !entry.stopRequestedAt && entry.switchedAt === switchedAt);
  }

  async lostWhileStarting(record, switchedAt) {
    const until = Date.parse(record.at) + this.settleMs;
    // Missing twice in a row: one unanswered tmux call is not an engine that stopped.
    let missing = 0;
    while (this.isCurrent(record.id, switchedAt) && (missing || Date.now() < until)) {
      missing = await this.tmux.exists(record.id) ? 0 : missing + 1;
      if (missing === 2) return `${record.target} stopped right after it started`;
      await pause(this.pollMs);
    }
    return null;
  }

  async rollback(record, reason) {
    const { id, metadata, history, target } = record;
    const at = new Date().toISOString();
    const event = { kind: "switch-failed", from: metadata.assistant, to: target, at };
    await this.store.set(id, { ...metadata, conversationHistory: history, contextTransition: null, migrationState: "failed", migrationError: reason, contextEvents: [...(metadata.contextEvents || []), event].slice(-MAX_CONTEXT_EVENTS) });
    await this.relaunch(id);
    logEvent("warn", "agent_switch_rolled_back", { sessionId: id, from: metadata.assistant, to: target, message: reason });
    await this.onRollback({ id, metadata, target, reason }).catch((error) => logEvent("warn", "agent_switch_notice_failed", { sessionId: id, message: error.message }));
  }

  async relaunch(id) {
    const entry = this.store.get(id);
    if (!await this.tmux.exists(id)) return this.tmux.restoreOne(id, entry);
    return this.tmux.restartAgent({ id, assistant: entry.assistant, model: entry.model, cwd: entry.cwd, threadId: threadOf(entry), yolo: Boolean(entry.yolo) });
  }

  /** Switches cut by a server stop, finished or undone at the next start. */
  async recover() {
    const names = (await fs.readdir(this.directory).catch(() => [])).filter((name) => FILE.test(name));
    for (const name of names) {
      const id = FILE.exec(name)[1];
      try {
        const record = await readJsonFile(this.file(id), null);
        if (record) await this.recoverOne(record);
        await this.end(id);
      } catch (error) { logEvent("error", "agent_switch_recovery_failed", { sessionId: id, message: error.message }); }
    }
  }

  async recoverOne(record) {
    const entry = this.store.get(record.id);
    if (!entry || record.stage === "committed") return;
    if (entry.assistant === record.target && entry.switchedAt !== record.metadata.switchedAt) {
      await this.store.set(record.id, { ...entry, ...record.update });
      return;
    }
    const panePid = await this.panePid(record.id);
    // No terminal left: the normal restoration starts the recorded engine, which is still the old one.
    if (!panePid || panePid === record.panePid) return;
    await this.rollback(record, "Noyau stopped during the switch");
  }
}
