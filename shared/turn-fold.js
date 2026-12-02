// SPDX-License-Identifier: AGPL-3.0-only
// Tours terminés : notes intermédiaires et groupes d'outils repliés en une ligne avant la réponse finale.
const time = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);
const isUser = (item) => item.direction === "in" && !item.toolGroup && !item.queuedItem && !item.pending;
const isWork = (item) => Boolean(item.toolGroup) || (item.direction === "out" && item.final === false);
const isAnswer = (item) => item.direction === "out" && item.final !== false && !item.toolGroup && !item.pending;

export function foldTurns(feed, { open = new Set(), disabled = false } = {}) {
  if (disabled || !feed?.length) return feed;
  const starts = [];
  feed.forEach((item, index) => { if (isUser(item)) starts.push(index); });
  if (!starts.length) return feed;
  const out = feed.slice(0, starts[0]);
  starts.forEach((start, turn) => {
    const end = turn + 1 < starts.length ? starts[turn + 1] : feed.length;
    const segment = feed.slice(start, end);
    const last = turn === starts.length - 1;
    const answerAt = segment.map(isAnswer).lastIndexOf(true);
    const work = answerAt > 0 ? segment.slice(1, answerAt).filter(isWork) : [];
    const calls = work.flatMap((item) => item.toolGroup || []);
    // Le dernier tour (en cours ou tout juste lu) reste déplié ; un tour sans réponse finale (interrompu) aussi.
    if (last || answerAt < 0 || !work.length || (!calls.length && work.length < 2)) { out.push(...segment); return; }
    const id = `turn-${segment[0].stableId || segment[0].at || start}`;
    const startAt = time(segment[0].at);
    const endAt = Math.max(time(segment[answerAt].at), ...calls.map((call) => time(call.endedAt || call.at)));
    const fold = { turnFold: { id, open: open.has(id), calls, notes: work.filter((item) => !item.toolGroup).length, durationMs: startAt && endAt > startAt ? endAt - startAt : 0 }, stableId: id, at: segment[0].at };
    out.push(segment[0]);
    segment.slice(1, answerAt).forEach((item) => { if (!isWork(item)) out.push(item); });
    out.push(fold);
    if (fold.turnFold.open) out.push(...work);
    out.push(...segment.slice(answerAt));
  });
  return out;
}
