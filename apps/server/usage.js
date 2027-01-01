// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { antigravityFamily } from "../../packages/shared/antigravity-family.js";
import { parseAcpUsage } from "./acp-client.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import platform from "./platform/index.js";
import { readHead, readLastBytes } from "./platform/file-range.js";
import { readConversationTail } from "./conversation-tail.js";
import { readableTranscript } from "./member-transcripts.js";
import { classifyUserText } from "./transcript-events.js";

const TAIL_BYTES = 512 * 1024;
const MAX_MEASURES = 500;
const OPEN_ROLLOUT = /rollout-[^/]*-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i;
// The first line of a Codex thread holds its origin, after its whole base instructions.
const CODEX_HEAD_BYTES = 256 * 1024;
const SHOWN_THREAD_MS = 5_000;
const MAX_SHOWN_THREADS = 200;

// End of a transcript as is (usage only needs the latest entries; a cut first line fails to parse and is skipped).
async function readTail(file, bytes = TAIL_BYTES) {
  if (!file) return "";
  return (await readLastBytes(file, bytes)).text;
}

function jsonLines(text) {
  return text.split("\n").reverse().flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function codexWindowLabel(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return "Window";
  if (value >= 8640) return "Semaine";
  if (value >= 1380) return `${Math.round(value / 1440)}j`;
  return `${Math.round(value / 60)}h`;
}

// Codex moves the reset time of one window by a second or two between readings.
const RESET_JITTER_MS = 60_000;

const timeOf = (value) => Date.parse(value || "") || 0;

export function isSameReset(left, right) {
  return Math.abs(timeOf(left) - timeOf(right)) <= RESET_JITTER_MS;
}

// Of two readings of a window: the later reset, then the most recent reading. One without a time counts as the oldest.
function isNewerReading(window, current) {
  if (!isSameReset(window.resetsAt, current.resetsAt)) return timeOf(window.resetsAt) > timeOf(current.resetsAt);
  const age = timeOf(window.observedAt) - timeOf(current.observedAt);
  return age ? age > 0 : window.remainingPercent < current.remainingPercent;
}

// One reading per window length out of several sessions' readings, whatever their order; a passed reset shows as renewed.
export function newestRateWindows(windows, now = Date.now()) {
  const newest = new Map();
  for (const window of windows) {
    const current = newest.get(window.windowMinutes);
    if (!current || isNewerReading(window, current)) newest.set(window.windowMinutes, window);
  }
  return [...newest.values()]
    .sort((left, right) => (left.windowMinutes || 0) - (right.windowMinutes || 0))
    .map((window) => refreshExpiredWindow(window, now));
}

export function codexRateWindows(rateLimits, observedAt = null) {
  return [rateLimits?.primary, rateLimits?.secondary]
    .filter((item) => item && Number.isFinite(Number(item.used_percent ?? item.usedPercent)))
    .map((item) => {
      const usedPercent = Number(item.used_percent ?? item.usedPercent);
      const windowMinutes = Number(item.window_minutes ?? item.windowDurationMins) || null;
      const resetsAt = item.resets_at ?? item.resetsAt;
      return {
        label: codexWindowLabel(windowMinutes),
        remainingPercent: Math.max(0, Math.round(100 - usedPercent)),
        resetsAt: resetsAt ? new Date(Number(resetsAt) * 1000).toISOString() : null,
        windowMinutes,
        ...(observedAt ? { observedAt } : {}),
      };
    });
}

export function parseCodexUsage(text) {
  const events = jsonLines(text).filter((item) => item.type === "event_msg" && item.payload?.type === "token_count" && item.payload.info);
  const event = events[0];
  if (!event) return null;
  // Codex also emits token_count without quotas (premium limit_id): keep the last carrier of limits.
  const limitsEvent = events.find((item) => item.payload.rate_limits?.primary) || event;
  const limits = limitsEvent.payload.rate_limits;
  const info = event.payload.info;
  const latest = info.last_token_usage || info.total_token_usage || {};
  const usedTokens = Number(latest.input_tokens || 0) + Number(latest.output_tokens || 0);
  const contextWindow = Number(info.model_context_window || 0);
  const remainingTokens = contextWindow ? Math.max(0, contextWindow - usedTokens) : null;
  const primary = limits?.primary;
  const rateWindows = codexRateWindows(limits, limitsEvent.timestamp);
  return {
    rateWindows,
    usedTokens,
    remainingTokens,
    contextWindow: contextWindow || null,
    contextPercent: contextWindow ? Math.max(0, Math.round((remainingTokens / contextWindow) * 100)) : null,
    rateRemainingPercent: primary ? Math.max(0, Math.round(100 - Number(primary.used_percent || 0))) : null,
    rateResetsAt: primary?.resets_at ? new Date(primary.resets_at * 1000).toISOString() : null,
    rateWindowMinutes: Number(primary?.window_minutes) || null,
    estimated: false,
  };
}

export function parseClaudeRateLimits(rateLimits, { utilizationPercent = false } = {}) {
  if (!rateLimits) return null;
  const parse = (item) => {
    if (!item) return null;
    let used = item.used_percentage ?? item.percent;
    if (used === null || used === undefined) {
      if (Number.isFinite(Number(item.utilization))) {
        const util = Number(item.utilization);
        used = (!utilizationPercent && util > 0 && util < 1 && !Array.isArray(rateLimits.limits)) ? util * 100 : util;
      }
    }
    if (used === null || used === undefined || !Number.isFinite(Number(used))) return null;
    const rawReset = item.resets_at;
    const resetsAt = Number(rawReset) ? new Date(Number(rawReset) * 1000).toISOString() : (rawReset && !Number.isNaN(new Date(rawReset).getTime()) ? new Date(rawReset).toISOString() : null);
    return { remainingPercent: Math.max(0, Math.round(100 - Number(used))), resetsAt };
  };

  let fiveHour = null;
  let sevenDay = null;
  if (Array.isArray(rateLimits.limits)) {
    const sessionLimit = rateLimits.limits.find((item) => item.kind === "session" || item.group === "session");
    const weeklyLimit = rateLimits.limits.find((item) => item.kind === "weekly_all" || item.group === "weekly");
    if (sessionLimit) fiveHour = parse(sessionLimit);
    if (weeklyLimit) sevenDay = parse(weeklyLimit);
  }
  if (!fiveHour && rateLimits.five_hour) fiveHour = parse(rateLimits.five_hour);
  if (!sevenDay && rateLimits.seven_day) sevenDay = parse(rateLimits.seven_day);

  if (!fiveHour && !sevenDay) return null;
  return { fiveHour, sevenDay, updatedAt: new Date().toISOString() };
}

// Limit resets granted to the account (cedar_ember in /api/oauth/usage); null when the response did not include grant data.
export function parseClaudeLimitResets(body, now = Date.now()) {
  const grants = body?.cedar_ember?.grants;
  if (!Array.isArray(grants)) return null;
  const active = grants.map((grant) => {
    const left = Number(grant?.resets_left);
    const endsAt = Date.parse(grant?.ends_at || "");
    if (!Number.isSafeInteger(left) || left <= 0 || grant.paused || (grant.ends_at && !(endsAt > now))) return null;
    return {
      id: String(grant.id ?? ""),
      label: String(grant.label || ""),
      left,
      total: Number(grant.resets_total) || left,
      usableNow: Boolean(grant.usable_now),
      endsAt: Number.isFinite(endsAt) ? new Date(endsAt).toISOString() : null,
      clears: Array.isArray(grant.clears) ? grant.clears.map(String) : [],
    };
  }).filter(Boolean);
  return { left: active.reduce((sum, grant) => sum + grant.left, 0), grants: active };
}

// Sets the window to 100% when its reset is behind us: without a new exchange,
// no agent reports the renewal and the screen would stay stuck at 0%.
export function refreshExpiredWindow(window, now = Date.now()) {
  if (!window) return window;
  const resetsAt = Date.parse(window.resetsAt || "");
  if (!Number.isFinite(resetsAt) || resetsAt > now) return window;
  return { ...window, remainingPercent: 100, resetsAt: null, renewed: true };
}

export function refreshExpiredQuota(quota, now = Date.now()) {
  if (!quota) return quota;
  const next = { ...quota };
  if (Array.isArray(quota.windows)) next.windows = quota.windows.map((window) => refreshExpiredWindow(window, now));
  if (Array.isArray(quota.families)) next.families = quota.families.map((window) => refreshExpiredWindow(window, now));
  // Windows paused by a used-up limit are no longer paused once it renewed.
  if (quota.unavailableWindows?.length && next.windows?.some((window) => window.renewed)) next.unavailableWindows = [];
  if (quota.fiveHour) next.fiveHour = refreshExpiredWindow(quota.fiveHour, now);
  if (quota.sevenDay) next.sevenDay = refreshExpiredWindow(quota.sevenDay, now);
  if (Number.isFinite(quota.remainingPercent) && next.windows?.length) {
    next.remainingPercent = next.windows[0].remainingPercent;
    next.resetsAt = next.windows[0].resetsAt;
  }
  return next;
}

export function parseClaudeUsage(text, contextWindow = 200_000) {
  const item = jsonLines(text).find((entry) => entry.type === "assistant" && entry.message?.model && entry.message.model !== "<synthetic>" && entry.message.usage);
  if (!item) return null;
  const usage = item.message.usage;
  const usedTokens = Number(usage.input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0) + Number(usage.cache_read_input_tokens || 0) + Number(usage.output_tokens || 0);
  // Unknown window: no percentage rather than a false "context saturated".
  const remainingTokens = contextWindow ? Math.max(0, contextWindow - usedTokens) : null;
  return {
    usedTokens,
    remainingTokens,
    contextWindow: contextWindow || null,
    contextPercent: contextWindow ? Math.max(0, Math.round((remainingTokens / contextWindow) * 100)) : null,
    rateRemainingPercent: null,
    rateResetsAt: null,
    // The alias picked ("opus") does not say which version answers: the transcript does.
    model: item.message.model,
    estimated: true,
  };
}

// After /clear or /compact, the transcript restarts empty: the context is new, not unknown.
export function parseFreshClaudeUsage(text, contextWindow = 200_000) {
  const lines = jsonLines(text);
  if (!lines.length || lines.some((entry) => entry.type === "assistant" && entry.message?.usage)) return null;
  return { usedTokens: 0, remainingTokens: contextWindow, contextWindow, contextPercent: 100, rateRemainingPercent: null, rateResetsAt: null, estimated: true };
}

export function parsePaneUsage(text) {
  const match = String(text).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").match(/(\d{1,3})%\s+context left/i);
  return match ? { contextPercent: Number(match[1]), remainingTokens: null, usedTokens: null, contextWindow: null, rateRemainingPercent: null, rateResetsAt: null, estimated: true } : null;
}

export async function lastClaudeMessage(file) {
  try {
    const item = jsonLines(await readTail(file)).find((entry) => entry.type === "assistant" && Array.isArray(entry.message?.content));
    return item?.message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim() || "";
  } catch {
    return "";
  }
}

export function parseAntigravityDb(buffer, contextWindow = 1_000_000, rateQuota = null) {
  if (!buffer || !buffer.length) return null;
  let usedTokens = null;
  let idx = 0;
  while ((idx = buffer.indexOf("bot-", idx + 1)) !== -1) {
    const start = Math.max(0, idx - 40);
    const slice = buffer.subarray(start, idx);
    for (let i = 0; i < slice.length - 3; i++) {
      if (slice[i] === 0x28) {
        let val = 0;
        let shift = 0;
        let j = i + 1;
        while (j < slice.length && j < i + 6) {
          const b = slice[j++];
          val |= (b & 0x7f) << shift;
          if (!(b & 0x80)) break;
          shift += 7;
        }
        if (val > 100 && val < 10_000_000) {
          usedTokens = val;
        }
      }
    }
  }
  if (usedTokens === null) return null;
  const remainingTokens = Math.max(0, contextWindow - usedTokens);
  const primary = rateQuota?.windows?.[0];
  return {
    usedTokens,
    remainingTokens,
    contextWindow,
    contextPercent: Math.max(0, Math.round((remainingTokens / contextWindow) * 100)),
    rateRemainingPercent: Number.isFinite(primary?.remainingPercent) ? primary.remainingPercent : null,
    rateResetsAt: primary?.resetsAt || null,
    estimated: false,
  };
}

export function parseAntigravityTranscript(text, contextWindow = 1_000_000, rateQuota = null) {
  const chars = text?.length || 0;
  if (chars <= 0) return null;
  const usedTokens = Math.round(chars / 3.8);
  const remainingTokens = Math.max(0, contextWindow - usedTokens);
  const primary = rateQuota?.windows?.[0];
  return {
    usedTokens,
    remainingTokens,
    contextWindow,
    contextPercent: Math.max(0, Math.round((remainingTokens / contextWindow) * 100)),
    rateRemainingPercent: Number.isFinite(primary?.remainingPercent) ? primary.remainingPercent : null,
    rateResetsAt: primary?.resetsAt || null,
    estimated: true,
  };
}

// A subagent or `codex exec` thread is never the one the pane shows.
async function isTypedThread(file) {
  const [line] = (await readHead(file, CODEX_HEAD_BYTES)).split("\n");
  if (/"thread_source":"subagent"|"source":\{"subagent"/.test(line)) return false;
  return !/"source":"exec"/.test(line);
}

async function lastTypedAt(file) {
  const entries = await readConversationTail(file, "codex", { userOnly: true, perRole: 1 }).catch(() => []);
  return entries.findLast((entry) => classifyUserText(entry.text))?.at || 0;
}

export class UsageService {
  constructor({
    codexRoot = path.join(os.homedir(), ".codex", "sessions"),
    claudeRoot = path.join(os.homedir(), ".claude", "projects"),
    claudeRootForAccount = null,
    antigravityRoot = path.join(os.homedir(), ".gemini", "antigravity-cli"),
    providerState = null,
    acpRoot = null,
    memberRoot = null,
  } = {}) {
    this.acpRoot = acpRoot;
    this.codexRoot = codexRoot;
    this.claudeRoot = claudeRoot;
    this.claudeRootForAccount = claudeRootForAccount;
    this.antigravityRoot = antigravityRoot;
    this.providerState = providerState;
    // memberRoot(engine, entry): where a sandboxed member's agent writes, null for the others.
    this.memberRoot = memberRoot;
    this.codexFiles = new Map();
    this.shownThreads = new Map();
    this.measures = new Map();
  }

  // Usage read from the end of a transcript, reused while the file is unchanged: the session list asks every agent's
  // usage every few seconds although most transcripts have not moved for hours. `variant`: anything else the result depends on.
  async measured(file, variant, read) {
    const { ino, size, mtimeMs } = await fs.stat(file);
    const key = `${ino}:${size}:${mtimeMs}:${variant}`;
    const known = this.measures.get(file);
    if (known?.key === key) return known.value;
    const value = await read();
    this.measures.delete(file);
    this.measures.set(file, { key, value });
    if (this.measures.size > MAX_MEASURES) this.measures.delete(this.measures.keys().next().value);
    return value;
  }

  async processTree(pid, seen = new Set()) {
    if (!pid || seen.has(pid)) return [];
    seen.add(pid);
    const children = await platform.childPids(pid).catch(() => []);
    const descendants = await Promise.all(children.map((child) => this.processTree(child, seen)));
    return [pid, ...descendants.flat()];
  }

  async discoverCodexThread(panePid, entry = null) {
    for (const pid of await this.processTree(panePid)) {
      try {
        const environment = await platform.processEnv(pid) || [];
        const value = environment.find((entry) => entry.startsWith("CODEX_THREAD_ID="))?.slice("CODEX_THREAD_ID=".length);
        // Codex announces a thread nothing has recorded yet: resuming it would make the agent exit with an error.
        if (value && await this.codexFile(value, entry)) return value;
      } catch { /* process exited */ }
      try {
        for (const target of await platform.openFiles(pid)) {
          const match = target.match(OPEN_ROLLOUT);
          if (match) return match[1];
        }
      } catch { /* process exited */ }
    }
    return null;
  }

  /**
   * The one conversation this pane's processes hold open, or null: none, or more than one. An environment variable is
   * not trusted here, as it may be inherited from whatever started tmux.
   */
  async ownCodexThread(panePid, entry = null, openFiles = platform.openFiles) {
    const threads = new Set();
    for (const pid of await this.processTree(panePid)) {
      for (const target of await openFiles(pid).catch(() => [])) {
        const id = target.match(OPEN_ROLLOUT)?.[1];
        const file = id && await this.codexFile(id, entry);
        if (file && await isTypedThread(file)) threads.add(id);
      }
    }
    return threads.size === 1 ? [...threads][0] : null;
  }

  // The thread shown by the pane, checked every few seconds. Null when it cannot be told: the known one stays.
  async currentCodexThread(panePid, entry) {
    const seen = this.shownThreads.get(panePid);
    if (seen && seen.known === entry.threadId && Date.now() - seen.at < SHOWN_THREAD_MS) return seen.promise;
    const promise = this.readShownThread(panePid, entry).catch(() => null);
    this.shownThreads.delete(panePid);
    this.shownThreads.set(panePid, { at: Date.now(), known: entry.threadId, promise });
    if (this.shownThreads.size > MAX_SHOWN_THREADS) this.shownThreads.delete(this.shownThreads.keys().next().value);
    return promise;
  }

  // Codex keeps the threads left behind open (/new, /resume, command center): the pane shows the one last typed into.
  async readShownThread(panePid, entry) {
    const open = await this.openCodexThreads(panePid);
    if (open.length === 1 && open[0] === entry.threadId) return entry.threadId;
    let shown = null;
    for (const threadId of open) {
      const file = await this.codexFile(threadId, entry);
      if (!file || !await isTypedThread(file)) continue;
      const typedAt = await lastTypedAt(file);
      if (typedAt && (!shown || typedAt > shown.typedAt || (typedAt === shown.typedAt && threadId === entry.threadId))) shown = { threadId, typedAt };
    }
    return shown?.threadId || null;
  }

  // Threads open in the pane's own Codex, not in a `codex exec` it launched.
  async openCodexThreads(panePid) {
    for (const pid of await this.processTree(panePid)) {
      const targets = await platform.openFiles(pid).catch(() => []);
      const threads = new Set(targets.map((target) => target.match(OPEN_ROLLOUT)?.[1]).filter(Boolean));
      if (threads.size) return [...threads];
    }
    return [];
  }

  async discoverClaudeTranscript(cwd, agentSessionId = null, claudeAccountId = null, profileId = null) {
    if (!cwd) return null;
    const member = this.memberRoot?.("claude", { profileId, claudeAccountId });
    if (!member && claudeAccountId && !this.claudeRootForAccount) return null;
    const dirName = cwd.replace(/[^a-zA-Z0-9]/g, "-");
    const dir = path.join(member ? member.root : claudeAccountId ? this.claudeRootForAccount(claudeAccountId) : this.claudeRoot, dirName);
    try {
      if (agentSessionId) {
        const specific = path.join(dir, `${agentSessionId}.jsonl`);
        if (await readableTranscript(specific, member)) return specific;
      }
      // An isolated account can host several agents in one project. Never bind
      // one of them to another agent's latest transcript while its hook starts.
      if (claudeAccountId || member) return null;
      const entries = await fs.readdir(dir);
      const files = await Promise.all(entries.filter((e) => e.endsWith(".jsonl")).map(async (entry) => {
        const file = path.join(dir, entry);
        try {
          return { file, time: (await fs.stat(file)).mtimeMs };
        } catch {
          return null;
        }
      }));
      return files.filter(Boolean).sort((a, b) => b.time - a.time)[0]?.file || null;
    } catch {
      return null;
    }
  }

  async readClaudeUsageTail(file, maxBytes = 4 * 1024 * 1024) {
    if (!file) return "";
    const handle = await fs.open(file, "r");
    try {
      const stat = await handle.stat();
      const CHUNK = 512 * 1024;
      let pos = stat.size;
      let bytesRead = 0;
      let remainder = "";
      while (pos > 0 && bytesRead < maxBytes) {
        const toRead = Math.min(CHUNK, pos);
        pos -= toRead;
        bytesRead += toRead;
        const buffer = Buffer.alloc(toRead);
        await handle.read(buffer, 0, toRead, pos);
        const chunkStr = buffer.toString("utf8") + remainder;
        if (chunkStr.includes('"usage"')) {
          return chunkStr;
        }
        remainder = chunkStr.slice(0, 4096);
      }
      return remainder;
    } finally {
      await handle.close();
    }
  }

  async discoverAntigravityConversation(panePid, cwd) {
    if (panePid) {
      for (const pid of await this.processTree(panePid)) {
        try {
          for (const link of await platform.openFiles(pid)) {
            const match = link.match(/\/presence\/([0-9a-f-]{36})\.lock$/i);
            if (match) return match[1];
          }
        } catch { /* process exited */ }
      }
      return null;
    }
    if (cwd) {
      try {
        const historyFile = path.join(this.antigravityRoot, "history.jsonl");
        const lines = (await readTail(historyFile, 128 * 1024)).split("\n").filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const entry = JSON.parse(lines[i]);
            if (entry.workspace && path.resolve(entry.workspace) === path.resolve(cwd) && entry.conversationId) {
              return entry.conversationId;
            }
          } catch {}
        }
      } catch {}
    }
    return null;
  }

  // `entry`: the agent the thread belongs to; a sandboxed member's threads are in its own home.
  async codexFile(threadId, entry = null) {
    if (!threadId) return null;
    const member = this.memberRoot?.("codex", entry);
    const root = member?.root || this.codexRoot;
    const key = `${root}|${threadId}`;
    try {
      const known = this.codexFiles.get(key);
      if (known) return await readableTranscript(known, member) ? known : null;
      const files = await fs.readdir(root, { recursive: true });
      const match = files.find((file) => file.endsWith(`${threadId}.jsonl`));
      const resolved = match ? path.join(root, match) : null;
      // Only a found file is remembered: a new thread is recorded a little after Codex announces it.
      if (!await readableTranscript(resolved, member)) return null;
      this.codexFiles.set(key, resolved);
      return resolved;
    } catch {
      return null;
    }
  }

  // Quotas belong to the account: the most recent Codex conversation is enough to refresh them.
  async recentCodexFiles(limit = 6) {
    let entries = [];
    try {
      entries = await fs.readdir(this.codexRoot, { recursive: true });
    } catch {
      return [];
    }
    const stats = await Promise.all(entries.filter((entry) => entry.endsWith(".jsonl")).map(async (entry) => {
      const file = path.join(this.codexRoot, entry);
      try {
        return { file, time: (await fs.stat(file)).mtimeMs };
      } catch {
        return null;
      }
    }));
    return stats.filter(Boolean).sort((left, right) => right.time - left.time).slice(0, limit).map(({ file }) => file);
  }

  async latestCodexRateWindows(limit = 6) {
    const readings = [];
    for (const file of await this.recentCodexFiles(limit)) {
      try {
        readings.push(...(parseCodexUsage(await readTail(file))?.rateWindows || []));
      } catch { /* file being written */ }
    }
    return newestRateWindows(readings);
  }

  async get(session, pane = "") {
    try {
      if (session.assistant === "acp" && this.acpRoot && /^[\w.-]+$/.test(String(session.id || ""))) {
        const state = await fs.readFile(path.join(this.acpRoot, `${session.id}.json`), "utf8").then(JSON.parse, () => null);
        const parsed = parseAcpUsage(state);
        if (parsed) return parsed;
      }
      if (session.assistant === "codex") {
        const threadId = session.threadId || (session.panePid ? await this.discoverCodexThread(session.panePid, session) : null);
        if (threadId) {
          const file = await this.codexFile(threadId, session);
          if (file) {
            const parsed = await this.measured(file, "", async () => parseCodexUsage(await readTail(file)));
            if (parsed) return parsed;
          }
        }
      }
      if (["claude", "claude-design"].includes(session.assistant)) {
        const transcriptPath = session.transcriptPath || await this.discoverClaudeTranscript(session.cwd, session.agentSessionId, session.claudeAccountId, session.profileId);
        if (transcriptPath) {
          const contextWindow = session.claudeContextWindow || null;
          const parsed = await this.measured(transcriptPath, String(contextWindow), async () => {
            const text = await this.readClaudeUsageTail(transcriptPath);
            return parseClaudeUsage(text, contextWindow) || parseFreshClaudeUsage(text, contextWindow);
          });
          if (parsed) return parsed;
        }
      }
      if (session.assistant === "antigravity") {
        const conversationId = session.conversationId || await this.discoverAntigravityConversation(session.panePid, session.cwd);
        if (conversationId) {
          const rateQuota = this.providerState ? antigravityFamily(this.providerState.get("antigravity"), session.model) : null;
          const dbFile = path.join(this.antigravityRoot, "conversations", `${conversationId}.db`);
          try {
            const handle = await fs.open(dbFile, "r");
            const stat = await handle.stat();
            const toRead = Math.min(stat.size, 128 * 1024);
            const buffer = Buffer.alloc(toRead);
            await handle.read(buffer, 0, toRead, stat.size - toRead);
            await handle.close();
            const parsed = parseAntigravityDb(buffer, 1_000_000, rateQuota);
            if (parsed) return parsed;
          } catch {}
          try {
            const transcriptFile = path.join(this.antigravityRoot, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
            const text = await readTail(transcriptFile, 128 * 1024);
            const parsed = parseAntigravityTranscript(text, 1_000_000, rateQuota);
            if (parsed) return parsed;
          } catch {}
        }
      }
    } catch { /* unavailable while agent writes */ }
    return parsePaneUsage(pane);
  }
}
