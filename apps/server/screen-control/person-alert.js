// SPDX-License-Identifier: AGPL-3.0-only
// Whatever waits for the person while an agent drives the screen reaches them: the computer's notification at once, then, with no
// answer, Noyau's request brought in front of them. Once per request, never while they type or hold the screen. It only shows
// the request: the answer stays theirs.
const RAISE_DELAY_MS = 15_000;
const RETRY_MS = 5000;
const TYPING_MS = 5000;
const WATCH_MS = 1000;
const GIVE_UP_MS = 30 * 60_000;
const MAX_REMEMBERED = 500;
// A tab or window of Noyau, as a browser titles it: never a terminal or a folder that merely has the word.
const NOYAU_WINDOW = /^(?:● )?Noyau(?:$| [—–-] )/;

export function createPersonAlert({ notifier, text, raiseDelayMs = RAISE_DELAY_MS, retryMs = RETRY_MS, watchMs = WATCH_MS, now = () => Date.now(), isEnabled = () => true }) {
  const seen = new Set();
  const timers = new Set();
  let failure = null;

  const later = (work, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); Promise.resolve(work()).catch(() => {}); }, ms);
    timer.unref?.();
    timers.add(timer);
  };

  async function notify(message) {
    const result = await notifier.notify(message);
    failure = result.ok ? null : { reason: result.reason, atMs: now() };
    return result;
  }

  // The window the agent was on comes back once the person has answered; a new tab of Noyau in that same window stays.
  async function bringForward(url, driver) {
    const windows = driver?.windows ? await driver.windows().catch(() => []) : [];
    const front = windows.find((item) => item.isActive);
    const noyau = windows.find((item) => NOYAU_WINDOW.test(String(item.title || "")));
    if (!(noyau && await driver.focusWindow?.(noyau.id).catch(() => false))) await notifier.open(url);
    return async () => { if (front && front.id !== noyau?.id) await driver.focusWindow?.(front.id); };
  }

  // idleMs: how long since the person touched the computer, null when unknown: then nothing is brought in front of them.
  function watch({ url, desktop, isPending, isHeld, idleMs, typingMs, onRestored }) {
    const until = now() + GIVE_UP_MS;
    const afterAnswer = (restore) => async () => {
      if (now() > until) return;
      if (await isPending()) later(afterAnswer(restore), watchMs);
      else {
        await restore();
        onRestored();
      }
    };
    const attempt = async () => {
      if (now() > until || !await isPending()) return;
      const idle = await idleMs();
      if (await isHeld() || idle === null || idle < typingMs) return later(attempt, retryMs);
      if (!await isPending()) return;
      later(afterAnswer(await bringForward(url, desktop())), watchMs);
    };
    later(attempt, raiseDelayMs);
  }

  return {
    // key names one request: it alerts once. Resolves with whether the computer's own notification went out.
    async raise({ key, kind, name, detail = "", url, desktop = () => null, isPending = () => false, isHeld = () => false, idleMs = () => notifier.idleMs(), typingMs = TYPING_MS, onRestored = () => {} }) {
      if (!isEnabled()) return { ok: false, reason: "off" };
      if (seen.has(key)) return { ok: !failure, repeated: true };
      seen.add(key);
      if (seen.size > MAX_REMEMBERED) seen.delete(seen.values().next().value);
      watch({ url, desktop, isPending, isHeld, idleMs, typingMs, onRestored });
      return notify({ ...text(kind, { name, detail }), url });
    },
    test: (url) => notify({ ...text("test"), url }),
    failure: () => failure,
    close() { for (const timer of timers) clearTimeout(timer); timers.clear(); },
  };
}
