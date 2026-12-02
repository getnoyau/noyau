// SPDX-License-Identifier: AGPL-3.0-only
// Place les appels d'outils dans le fil de conversation et applique le niveau d'affichage choisi.
export const DISPLAY_LEVELS = ["all", "failed", "zen"];

const time = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);
const ACTIVE = new Set(["running", "error", "interrupted", "background"]);

// Masquer les réussis : un appel reste visible tant qu'il tourne ou s'il a échoué.
export function visibleCalls(calls, level) {
  if (level === "zen") return [];
  if (level === "failed") return calls.filter((call) => ACTIVE.has(call.status));
  return calls;
}

// Zen : seuls les demandes et les réponses finales restent ; les notes intermédiaires disparaissent.
export function visibleMessages(feed, level) {
  if (level !== "zen") return feed;
  return feed.filter((item) => !(item.direction === "out" && item.final === false && !item.toolGroup));
}

// Les appels consécutifs (sans message entre eux) forment un groupe, placé après les messages de même date.
export function mergeToolGroups(feed, calls) {
  if (!calls?.length) return feed;
  const ordered = [...calls].sort((a, b) => time(a.at) - time(b.at));
  const out = [];
  let cursor = 0;
  let group = null;
  const flush = () => { if (group) { out.push({ toolGroup: group, stableId: `tools-${group[0].id}`, at: group[0].at }); group = null; } };
  for (const item of feed) {
    // Éléments locaux (file d'attente, envoi en cours) : toujours après les appels déjà reçus.
    const local = item.queuedItem || item.pending;
    while (cursor < ordered.length && (local || (ordered[cursor].at && time(ordered[cursor].at) < time(item.at)))) {
      (group ||= []).push(ordered[cursor]);
      cursor += 1;
    }
    flush();
    out.push(item);
  }
  const rest = ordered.slice(cursor);
  if (rest.length) {
    // Les appels restants suivent le dernier message reçu, avant les éléments locaux.
    const firstLocal = out.findIndex((item) => item.queuedItem || item.pending);
    const entry = { toolGroup: rest, stableId: `tools-${rest[0].id}`, at: rest[0].at };
    if (firstLocal < 0) out.push(entry); else out.splice(firstLocal, 0, entry);
  }
  return out;
}

const KIND_ORDER = ["command", "edit", "write", "read", "search", "web", "browser", "agent", "mcp", "todo", "other"];

// Résumé du groupe : nombre d'appels par nature, fichiers modifiés distincts, échecs.
export function summarizeGroup(calls) {
  const counts = {};
  const files = new Set();
  let failed = 0; let running = 0;
  for (const call of calls) {
    if (call.kind === "edit" || call.kind === "write") for (const change of call.changes?.length ? call.changes : [{ path: call.detail || call.title }]) files.add(change.path);
    else counts[call.kind] = (counts[call.kind] || 0) + 1;
    if (call.status === "error" || call.status === "interrupted") failed += 1;
    if (call.status === "running") running += 1;
  }
  const parts = KIND_ORDER.filter((kind) => counts[kind]).map((kind) => ({ kind, count: counts[kind] }));
  if (files.size) parts.splice(Math.min(1, parts.length), 0, { kind: "edit", count: files.size });
  return { parts, failed, running, total: calls.length };
}
