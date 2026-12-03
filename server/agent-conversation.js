// SPDX-License-Identifier: AGPL-3.0-only
import { readToolLog } from "./tool-activity.js";
import { conversationEvents, parseTranscriptLine } from "./agent-map.js";
import { readConversationTail } from "./conversation-tail.js";
import fs from "node:fs/promises";
import { readAntigravityFts } from "./antigravity-fts.js";
import { antigravityUserText } from "./handover.js";
import { readGzipLines } from "./storage-maintenance.js";
const conversationCache = new Map();

export function clearConversationCache(file = null) {
  if (file) conversationCache.delete(file);
  else conversationCache.clear();
}

const MAX_CACHED_ENTRIES = 4000;
// Messages read per role on a first read; scrolling up asks for more (`depth`), up to what the client can show.
export const TAIL_PER_ROLE = 20;
const MAX_PER_ROLE = 200;
// Lecture incrementale: un agent qui travaille ajoute des lignes au transcript; on ne relit que la fin ajoutee.
export async function transcriptEntries(file, assistant, agentMap, { depth = TAIL_PER_ROLE } = {}) {
  // Coarse steps: scrolling up 20 messages at a time re-reads the tail at most three times.
  const perRole = [TAIL_PER_ROLE, 50, 100, MAX_PER_ROLE].find((step) => step >= (Number(depth) || 0)) || MAX_PER_ROLE;
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) {
    // Storage maintenance compresses idle transcripts: read the .gz in place, the original never comes back on its own.
    const gz = await fs.stat(`${file}.gz`).catch(() => null);
    if (gz) return compressedEntries(`${file}.gz`, assistant, gz);
    return readConversationTail(file, assistant, { perRole }).catch(() => agentMap.transcriptEntries(file, assistant));
  }
  let cached = conversationCache.get(file);
  // Older messages asked for than the cached tail holds: read further back once, then keep following the end.
  if (cached && cached.entries.partial && perRole > (cached.perRole || TAIL_PER_ROLE)) cached = null;
  if (cached && cached.ino === stat.ino && cached.offset === stat.size) return cached.entries;
  if (cached && cached.ino === stat.ino && stat.size > cached.offset && stat.size - cached.offset < 32 * 1024 * 1024) {
    const handle = await fs.open(file, "r");
    try {
      const length = stat.size - cached.offset;
      const block = Buffer.alloc(length);
      await handle.read(block, 0, length, cached.offset);
      const end = block.lastIndexOf(10);
      if (end < 0) return cached.entries;
      const added = [];
      for (const line of block.subarray(0, end).toString("utf8").split("\n")) {
        if (!line || line.length > 2 * 1024 * 1024) continue;
        const entry = parseTranscriptLine(line, assistant);
        if (entry) added.push(entry);
      }
      const merged = [...cached.entries, ...added];
      const entries = added.length ? Object.assign(merged.slice(-MAX_CACHED_ENTRIES), { partial: Boolean(cached.entries.partial) || merged.length > MAX_CACHED_ENTRIES }) : cached.entries;
      conversationCache.set(file, { ino: stat.ino, offset: cached.offset + end + 1, entries, perRole: cached.perRole });
      return entries;
    } finally { await handle.close(); }
  }
  const entries = await readConversationTail(file, assistant, { perRole }).catch(async () => Object.assign(await agentMap.transcriptEntries(file, assistant), { partial: false }));
  // Derniere ligne peut-etre en cours d'ecriture: la suite reprendra apres le dernier saut de ligne complet.
  const offset = await lastCompleteOffset(file, stat.size);
  conversationCache.set(file, { ino: stat.ino, offset, entries, perRole });
  if (conversationCache.size > 100) conversationCache.delete(conversationCache.keys().next().value);
  return entries;
}

async function compressedEntries(file, assistant, stat) {
  const cached = conversationCache.get(file);
  if (cached && cached.ino === stat.ino && cached.offset === stat.size) return cached.entries;
  const all = [];
  let dropped = false;
  await readGzipLines(file, (line) => {
    const entry = parseTranscriptLine(line, assistant);
    if (!entry) return;
    all.push(entry);
    if (all.length > MAX_CACHED_ENTRIES * 2) { all.splice(0, all.length - MAX_CACHED_ENTRIES); dropped = true; }
  });
  const entries = Object.assign(all.slice(-MAX_CACHED_ENTRIES), { partial: dropped || all.length > MAX_CACHED_ENTRIES, compressed: true });
  conversationCache.set(file, { ino: stat.ino, offset: stat.size, entries });
  if (conversationCache.size > 100) conversationCache.delete(conversationCache.keys().next().value);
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

// `tools` ajoute les appels d'outils lus dans le même transcript (journal d'activité de la conversation).
// `depth`: how many recent messages the client wants (its page size grows as it scrolls up).
export async function readAgentConversation(metadata, { handover, agentMap, working = false, tools = false, depth = TAIL_PER_ROLE }) {
  const [file, previous] = await Promise.all([agentTranscriptFile(metadata, handover), storedHistory(metadata)]);
  const fts = !file && metadata.assistant === "antigravity" ? await readAntigravityFts(metadata.conversationId, { userText: antigravityUserText }).catch(() => null) : null;
  if (!file && !fts?.length) return { available: previous.length > 0, messages: previous.slice(-200) };
  // Transcript et journal d'outils sont indépendants : lus en parallèle, la réponse attend le plus lent, pas leur somme.
  const toolsRead = tools && file ? readToolLog(file, metadata.assistant === "claude-design" ? "claude" : metadata.assistant).catch(() => null) : null;
  const entries = fts || await transcriptEntries(file, metadata.assistant, agentMap, { depth });
  const events = conversationEvents(entries, { working, notes: true });
  const messages = events.slice(-200).map(({ direction, kind, from, text, at, final, delegated }) => ({ ...(delegated ? { delegated: true } : {}), direction, kind, from, text: text.slice(0, 16384), truncated: text.length > 16384, at, final }));
  const current = previous.length ? messages.filter((message) => !(message.direction === "in" && /^(?:Tu es (?:Codex|Claude) et tu reprends le travail d.un agent|Tu reprends (?:le )?travail d.un autre agent|Tu reprends le travail d.un agent .+ dans .+ Aucun historique lisible)/i.test(message.text))) : messages;
  const calls = toolsRead ? (await toolsRead)?.list() || [] : undefined;
  // Bandeau « messages plus anciens » seulement quand quelque chose a vraiment été laissé de côté.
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

const ENGINE_ERROR_RULES = [
  { kind: "model_unsupported", pattern: /(?:■\s*\{|"type"\s*:\s*"error"|status\s*:?\s*400)[\s\S]{0,260}(?:model_not_in_accessible_catalog|not\s+supported\s+when\s+using\s+codex\s+with\s+a\s+chatgpt\s+account|"code"\s*:\s*"model_not_found")/i },
  { kind: "subscription", pattern: /(?:■\s*\{|"type"\s*:\s*"error"|error\s*:|status\s*:?\s*402)[\s\S]{0,200}(?:subscription\s+(?:has\s+)?(?:expired|ended|canceled|cancelled|inactive|failed|not\s+renewed)|payment\s+required|billing\s+(?:error|issue|failed)|account_deactivated|\b402\b)/i },
  { kind: "auth", pattern: /(?:■\s*\{|"type"\s*:\s*"error"|error\s*:|status\s*:?\s*401)[\s\S]{0,200}(?:invalid_api_key|token_expired|refresh_token_reused|authentication\s+(?:failed|error|required)|"code"\s*:\s*"unauthorized"|\b401\b)/i },
];

export function paneEngineError(screen) {
  // N'inspecter que la fin de l'écran visible pour éviter de réagir à d'anciens messages ou citations dans le fil.
  const tail = stripPaneControl(screen).split("\n").slice(-20).join("\n");
  for (const { kind, pattern } of ENGINE_ERROR_RULES) {
    if (activePaneMatch(tail, pattern)) return { kind };
  }
  return null;
}
