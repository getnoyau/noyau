// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { RESUME_MARKER } from "./resume-marker.js";
import { readToolLog } from "./tool-activity.js";
import { conversationEvents, parseTranscriptLine, mayHoldMessage } from "./transcript-events.js";
import { readConversationTail } from "./conversation-tail.js";
import fs from "node:fs/promises";
import { readAntigravityFts } from "./antigravity-fts.js";
import { antigravityUserText } from "./handover.js";
import { readGzipLines } from "./storage-maintenance.js";
import { findPinnedMessage } from "../../packages/shared/pinned-messages.js";
import { TranscriptCache, entryBytes, MAX_TRANSCRIPT_BYTES } from "./transcript-cache.js";
const conversationCache = new TranscriptCache();
// One read per file at a time: screens and profiles opening the same agent share it instead of each parsing the file.
const pendingReads = new Map();

export function clearConversationCache(file = null) {
  if (file) { conversationCache.delete(file); conversationCache.delete(`${file}.gz`); }
  else conversationCache.clear();
}

const MAX_CACHED_ENTRIES = 4000;
// Appended bytes read at once; past this the tail is read afresh (bounded) rather than the whole gap.
const MAX_APPEND_BYTES = 32 * 1024 * 1024;
// Messages read per role on a first read; scrolling up asks for more (`depth`), up to what the client can show.
const TAIL_PER_ROLE = 20;
const MAX_PER_ROLE = 200;
// A pin can be far behind those messages: this bounds how far back its transcript is read, and how many neighbours come with it.
const MAX_PIN_READ_BYTES = 512 * 1024 * 1024;
const PIN_NEIGHBOURS = 10;
// Older transcripts contain French handovers without a resume marker.
const UNMARKED_HANDOVER = /^(?:Tu es (?:Codex|Claude) et tu reprends le travail d.un agent|Tu reprends (?:le )?travail d.un autre agent|Tu reprends le travail d.un agent .+ dans .+ Aucun historique lisible|You are taking over from a .+ agent in .+\. No readable history was found\.)/i;

function shared(key, read) {
  const pending = pendingReads.get(key);
  if (pending) return pending;
  const promise = read().finally(() => pendingReads.delete(key));
  pendingReads.set(key, promise);
  return promise;
}

// Incremental reading: a working agent appends lines to the transcript; only the appended end is reread.
// Unchanged file (same inode, size and mtime): answered from memory without opening it.
export async function transcriptEntries(file, assistant, agentMap, { depth = TAIL_PER_ROLE } = {}) {
  // Coarse steps: scrolling up 20 messages at a time re-reads the tail at most three times.
  const perRole = [TAIL_PER_ROLE, 50, 100, MAX_PER_ROLE].find((step) => step >= (Number(depth) || 0)) || MAX_PER_ROLE;
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) {
    // Storage maintenance compresses idle transcripts: read the .gz in place, the original never comes back on its own.
    const gz = await fs.stat(`${file}.gz`).catch(() => null);
    if (gz) return shared(`${file}.gz`, () => compressedEntries(`${file}.gz`, assistant, gz));
    return readConversationTail(file, assistant, { perRole }).catch(() => agentMap.transcriptEntries(file, assistant));
  }
  const fresh = (cached) => cached && cached.ino === stat.ino && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && !(cached.entries.partial && perRole > (cached.perRole || TAIL_PER_ROLE));
  if (fresh(conversationCache.get(file))) return conversationCache.get(file).entries;
  return shared(`${file}|${perRole}`, async () => {
    let cached = conversationCache.get(file);
    if (fresh(cached)) return cached.entries;
    // Older messages asked for than the cached tail holds: read further back once, then keep following the end.
    if (cached && cached.entries.partial && perRole > (cached.perRole || TAIL_PER_ROLE)) cached = null;
    if (cached && cached.ino === stat.ino && stat.size >= cached.offset && stat.size - cached.offset < MAX_APPEND_BYTES) {
      const entries = await appendedEntries(file, assistant, cached, stat);
      if (entries) return entries;
    }
    const entries = await readConversationTail(file, assistant, { perRole }).catch(async () => Object.assign(await agentMap.transcriptEntries(file, assistant), { partial: false }));
    // Last line may be mid-write: the next read resumes after the last complete newline.
    const offset = await lastCompleteOffset(file, stat.size);
    conversationCache.set(file, { ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, offset, entries, perRole });
    return entries;
  });
}

// Parse only the bytes written since the cached read; null when the file no longer matches what was cached.
async function appendedEntries(file, assistant, cached, stat) {
  const handle = await fs.open(file, "r");
  try {
    const length = stat.size - cached.offset;
    const block = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(block, 0, length, cached.offset);
    const end = block.subarray(0, bytesRead).lastIndexOf(10);
    const keep = { ...cached, size: stat.size, mtimeMs: stat.mtimeMs };
    if (end < 0) { conversationCache.set(file, keep); return cached.entries; }
    const added = [];
    let from = 0;
    while (from < end) {
      const stop = block.indexOf(10, from);
      const line = block.subarray(from, stop);
      from = stop + 1;
      if (!line.length || line.length > 2 * 1024 * 1024 || !mayHoldMessage(line, assistant)) continue;
      const entry = parseTranscriptLine(line.toString("utf8"), assistant);
      if (entry) added.push(entry);
    }
    let entries = cached.entries;
    if (added.length) {
      const merged = [...cached.entries, ...added];
      entries = Object.assign(merged.slice(-MAX_CACHED_ENTRIES), { partial: Boolean(cached.entries.partial) || merged.length > MAX_CACHED_ENTRIES });
    }
    conversationCache.set(file, { ...keep, offset: cached.offset + end + 1, entries });
    return entries;
  } finally { await handle.close(); }
}

async function compressedEntries(file, assistant, stat) {
  const cached = conversationCache.get(file);
  if (cached && cached.ino === stat.ino && cached.offset === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.entries;
  const all = [];
  let dropped = false;
  let bytes = 0;
  await readGzipLines(file, (line) => {
    if (!mayHoldMessage(line, assistant)) return;
    const entry = parseTranscriptLine(line, assistant);
    if (!entry) return;
    all.push(entry);
    bytes += entryBytes(entry);
    while (bytes > MAX_TRANSCRIPT_BYTES || all.length > MAX_CACHED_ENTRIES) {
      bytes -= entryBytes(all.shift());
      dropped = true;
    }
  });
  const entries = Object.assign(all.slice(-MAX_CACHED_ENTRIES), { partial: dropped || all.length > MAX_CACHED_ENTRIES, compressed: true });
  conversationCache.set(file, { ino: stat.ino, offset: stat.size, mtimeMs: stat.mtimeMs, entries });
  return entries;
}

async function lastCompleteOffset(file, size) {
  if (!size) return 0;
  const handle = await fs.open(file, "r");
  try {
    const length = Math.min(size, 1024 * 1024);
    const block = Buffer.alloc(length);
    await handle.read(block, 0, length, size - length);
    const end = block.lastIndexOf(10);
    return end < 0 ? size : size - length + end + 1;
  } finally { await handle.close(); }
}

let historyReader = null;

// The server keeps each session's displayed history in its own file (SessionsStore); metadata only points to it.
export function setConversationHistoryReader(reader) { historyReader = reader; }

export async function storedHistory(metadata) {
  if (Array.isArray(metadata?.conversationHistory)) return metadata.conversationHistory;
  if (!metadata?.conversationHistoryRef || !historyReader) return [];
  const history = await historyReader(metadata).catch(() => []);
  return Array.isArray(history) ? history : [];
}

// Resolve only a provider identifier belonging to this agent, never a latest-by-folder guess.
export async function agentTranscriptFile(metadata, handover) {
  const args = { ...metadata, strict: true };
  return metadata.assistant === "codex" ? await handover.codexFile(args)
    : ["claude", "claude-design"].includes(metadata.assistant) ? await handover.claudeFile(args)
    : metadata.assistant === "antigravity" ? await handover.antigravityFile(args) : null;
}

function displayedMessages(events, previous) {
  const messages = events.map(({ direction, kind, from, text, at, final, delegated }) => ({ ...(delegated ? { delegated: true } : {}), direction, kind, from, text: text.slice(0, 16384), truncated: text.length > 16384, at, final }));
  return previous.length ? messages.filter((message) => !(message.direction === "in" && (message.text?.startsWith(RESUME_MARKER) || UNMARKED_HANDOVER.test(message.text)))) : messages;
}

// The pinned message and its neighbours, wherever it is in the history; empty when it is really gone.
export async function readMessagesAroundPin(metadata, pin, { handover, agentMap }) {
  const around = (messages) => {
    const index = messages.indexOf(findPinnedMessage(pin, messages));
    return index < 0 ? [] : messages.slice(Math.max(0, index - PIN_NEIGHBOURS), index + PIN_NEIGHBOURS + 1);
  };
  const [file, previous] = await Promise.all([agentTranscriptFile(metadata, handover), storedHistory(metadata)]);
  const stored = around(previous);
  if (stored.length) return stored;
  const since = typeof pin.at === "number" ? pin.at : Date.parse(pin.at || "") || 0;
  if (!since) return [];
  const entries = file
    ? await shared(`${file}|pin|${since}`, () => readConversationTail(file, metadata.assistant, { since, olderEntries: PIN_NEIGHBOURS, maxBytes: MAX_PIN_READ_BYTES }).catch(() => transcriptEntries(file, metadata.assistant, agentMap, { depth: MAX_PER_ROLE })))
    : metadata.assistant === "antigravity" ? await readAntigravityFts(metadata.conversationId, { userText: antigravityUserText }).catch(() => null) : null;
  return around(displayedMessages(conversationEvents(entries || [], { notes: true }), previous));
}

// `tools` adds the tool calls read from the same transcript (the conversation's activity log).
// `depth`: how many recent messages the client wants (its page size grows as it scrolls up).
// A `working` option from callers is ignored: progress notes always show the last reply, working or not.
export async function readAgentConversation(metadata, { handover, agentMap, tools = false, depth = TAIL_PER_ROLE }) {
  const [file, previous] = await Promise.all([agentTranscriptFile(metadata, handover), storedHistory(metadata)]);
  const fts = !file && metadata.assistant === "antigravity" ? await readAntigravityFts(metadata.conversationId, { userText: antigravityUserText }).catch(() => null) : null;
  if (!file && !fts?.length) return { available: previous.length > 0, messages: previous.slice(-200) };
  // Transcript and tool log are independent: read in parallel, the reply waits for the slower one, not their sum.
  const toolsRead = tools && file ? readToolLog(file, metadata.assistant === "claude-design" ? "claude" : metadata.assistant).catch(() => null) : null;
  const entries = fts || await transcriptEntries(file, metadata.assistant, agentMap, { depth });
  // With notes the last reply is always flushed: `working` changes nothing, so the transcript never waits for the pane capture.
  const events = conversationEvents(entries, { working: false, notes: true });
  const current = displayedMessages(events.slice(-200), previous);
  const calls = toolsRead ? (await toolsRead)?.list() || [] : undefined;
  // "Older messages" banner only when something was really left out.
  const partial = Boolean(entries.partial) || events.length > 200 || previous.length + current.length > 200;
  // `more`: the transcript start was not read yet, a deeper read (larger depth) finds older messages.
  const more = !fts && Boolean(entries.partial) && events.length < 200;
  return { available: true, partial, more, messages: [...previous, ...current].slice(-200), ...(calls ? { calls } : {}) };
}

// Visible terminal tail, never interpreted as a completed assistant message.
export function liveActivity(screen) {
  const clean = String(screen || "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const meaningful = clean.filter((line) => {
    if (/^[-─_=·*~—│┃┌┐└┘├┤┬┴┼]+$/.test(line)) return false;
    if (/press (up|down|esc|ctrl|\?|enter)|type your message|for shortcuts|to interrupt|ctrl\+[a-z]|cmd\+[a-z]/i.test(line)) return false;
    if (/^[>❯»$#]\s*$/.test(line)) return false;
    if (/^(bypass hook|dangerously|--no-alt-screen|check_for_update)/i.test(line)) return false;
    return true;
  });

  const lines = meaningful.length > 0 ? meaningful : clean;
  return lines.slice(-12).join("\n").slice(-1400);
}

const stripPaneControl = (screen) => String(screen || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

function activePaneMatch(clean, regex) {
  const match = regex.exec(clean);
  if (!match) return null;
  const line = clean.slice(clean.lastIndexOf("\n", match.index) + 1, match.index);
  if (/^\s*[›❯>]\s*/.test(line)) return null;
  const after = clean.slice(match.index, match.index + 800);
  if (/(?:^|\n)[ \t]*[›❯>][ \t]*\S/.test(after)) return null;
  return { match, after };
}

// Codex prints subscription errors in its TUI, not necessarily in its transcript.
// Inspect only the visible pane, and reject a later prompt or a quoted user prompt.
export function codexPaneQuotaExhausted(screen) {
  const found = activePaneMatch(stripPaneControl(screen), /you['’]ve\s+hit\s+your\s+usage\s+limit/i);
  return Boolean(found && /upgrade\s+to\s+pro|chatgpt\.com\s*\/\s*settings\s*\/\s*usage|try\s+again\s+at/i.test(found.after));
}

// Antigravity prints third-party and individual quota errors only in its TUI, never in the transcript.
// A line of its own, or after an error mark: the same words quoted in a sentence or a command are not an error.
export function paneQuotaError(screen) {
  const tail = stripPaneControl(screen).split("\n").slice(-20).join("\n");
  const found = activePaneMatch(tail, /^[ \t]*(?:(?:[⚠■⎿✗×]|\w*error\b)[^\n]*|_[ \t]+)?(?:(?:third-party|individual)\s+quota\s+reached|resource_exhausted)[^\n]*/im);
  if (!found) return null;
  const collected = [];
  for (const rawLine of found.after.split("\n")) {
    const line = rawLine.trim();
    if (!line || /^error\s+id\s*:/i.test(line) || /^[─━═\-]{3,}/.test(line) || /^[›❯>](?:\s|$)/.test(line) || /^\?\s*for\s+shortcuts/i.test(line)) break;
    collected.push(line.replace(/^⚠\s*/, ""));
    if (collected.join(" ").length >= 260) break;
  }
  const text = collected.join(" ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 280) : null;
}

const ENGINE_ERROR_RULES = [
  { kind: "model_unsupported", pattern: /(?:■\s*\{|"type"\s*:\s*"error"|status\s*:?\s*400)[\s\S]{0,260}(?:model_not_in_accessible_catalog|not\s+supported\s+when\s+using\s+codex\s+with\s+a\s+chatgpt\s+account|"code"\s*:\s*"model_not_found")/i },
  { kind: "subscription", pattern: /(?:■\s*\{|"type"\s*:\s*"error"|error\s*:|status\s*:?\s*402)[\s\S]{0,200}(?:subscription\s+(?:has\s+)?(?:expired|ended|canceled|cancelled|inactive|failed|not\s+renewed)|payment\s+required|billing\s+(?:error|issue|failed)|account_deactivated|\b402\b)/i },
  { kind: "auth", pattern: /(?:(?:■\s*\{|"type"\s*:\s*"error"|error\s*:|status\s*:?\s*401)[\s\S]{0,200}(?:invalid_api_key|token_expired|refresh_token_reused|authentication\s+(?:failed|error|required)|"code"\s*:\s*"unauthorized"|\b401\b)|login\s+expired\s*[·•-]\s*please\s+run\s+\/login)/i },
];

export function paneEngineError(screen) {
  // Inspect only the end of the visible screen to avoid reacting to old messages or quotes in the thread.
  const tail = stripPaneControl(screen).split("\n").slice(-20).join("\n");
  for (const { kind, pattern } of ENGINE_ERROR_RULES) {
    if (activePaneMatch(tail, pattern)) return { kind };
  }
  return null;
}
