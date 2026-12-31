// SPDX-License-Identifier: AGPL-3.0-only
// Follows the calls a conversation shows in progress: one light request a second, so that their end shows at once, and the
// one place that knows the screen has lost its server while a spinner turns.
export const WATCH_INTERVAL_MS = 1_000;
// A slow link is not a lost one: another request goes beside the one that is late, and the first answer counts.
const LATE_AFTER_MS = 2_000;
const MAX_IN_FLIGHT = 4;
const LOST_AFTER_MS = 5_000;
const FROZEN_MS = 3 * WATCH_INTERVAL_MS;
const MAX_REMEMBERED = 60;

const isActive = (call) => call.status === "running" || (call.status === "background" && !call.isQuiet);
export const activeIds = (calls) => (calls || []).filter(isActive).slice(-20).map((call) => call.id);

/** What was learned, newest last: an ended call is no longer asked about, but its end must stay known. */
export const remember = (latest, calls) => new Map([...latest, ...calls.map((call) => [call.id, call])].slice(-MAX_REMEMBERED));

/** The shown calls with what the light reading learned since; the end of a call is never undone by an older full reading. */
export function withLatest(calls, latest) {
  if (!latest.size) return calls;
  let hasChanged = false;
  const next = calls.map((call) => {
    const known = latest.get(call.id);
    if (!known || !["running", "background"].includes(call.status) || JSON.stringify(known) === JSON.stringify(call)) return call;
    hasChanged = true;
    return known;
  });
  return hasChanged ? next : calls;
}

/**
 * ask(ids, signal): the light request. onLost(sinceMs): no answer for five seconds, the last one was at sinceMs.
 * onBack(): the server answers again, or the page was hidden: older requests may never be answered.
 */
export function createRunningWatch({ ask, ids, isHidden, onCalls, onLost, onBack, now = Date.now, setTimer = setInterval, clearTimer = clearInterval }) {
  const requests = new Set();
  let newestAnswerMs = 0;
  let answeredAtMs = now();
  let isLost = false;
  let isResting = true;
  let isUnknown = false;
  let tickedAtMs = now();

  const answered = () => {
    answeredAtMs = now();
    if (isLost) { isLost = false; onLost(null); onBack(); }
  };
  const drop = (isOld = () => true) => { for (const request of [...requests]) if (isOld(request)) { requests.delete(request); request.controller.abort(); } };
  async function send(wanted) {
    const mine = { controller: new AbortController(), startedAtMs: now() };
    requests.add(mine);
    // An answer that a newer one overtook would bring back an older state.
    const isCurrent = () => requests.has(mine) && mine.startedAtMs >= newestAnswerMs;
    try {
      const result = await ask(wanted, mine.controller.signal);
      if (!isCurrent()) return;
      newestAnswerMs = mine.startedAtMs;
      answered();
      onCalls(Array.isArray(result?.calls) ? result.calls : []);
      drop((request) => request.startedAtMs < mine.startedAtMs);
    } catch (error) {
      // An answer that refuses is still an answer; a proxy whose server is away says 502 to 504.
      if (isCurrent() && error?.status && error.status < 500) { isUnknown = error.status === 404; answered(); }
    } finally {
      requests.delete(mine);
    }
  }
  function tick() {
    // The page itself was frozen (sleep, lock): that silence is not the server's either.
    if (now() - tickedAtMs > FROZEN_MS) { isResting = true; drop(); }
    tickedAtMs = now();
    const wanted = isHidden() || isUnknown ? [] : ids();
    if (!wanted.length) {
      drop();
      isResting = true;
      if (isLost && !isHidden()) { isLost = false; onLost(null); }
      return;
    }
    // Nothing was asked meanwhile, so the silence says nothing about the server.
    if (isResting) { isResting = false; if (!isLost) answeredAtMs = now(); }
    if (!isLost && now() - answeredAtMs >= LOST_AFTER_MS) { isLost = true; onLost(answeredAtMs); }
    const lastSentMs = Math.max(0, ...[...requests].map((request) => request.startedAtMs));
    if (requests.size && now() - lastSentMs < LATE_AFTER_MS) return;
    // The oldest gives its place: a server that is back must not wait behind requests that will never be answered.
    if (requests.size >= MAX_IN_FLIGHT) { const [oldest] = requests; drop((request) => request === oldest); }
    void send(wanted);
  }
  const timer = setTimer(tick, WATCH_INTERVAL_MS);
  return {
    /** The page is looked at again: do not wait for the next second, nor for a request asked before. */
    wake() { drop(); isResting = true; onBack(); tick(); },
    stop() { clearTimer(timer); drop(); },
  };
}
