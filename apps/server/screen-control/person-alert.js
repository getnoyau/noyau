// SPDX-License-Identifier: AGPL-3.0-only
// Whatever waits for the person while an agent drives the screen reaches them: the computer's notification at once, then, with no
// answer, a window that already shows Noyau brought in front of them. Never a new tab: it would open over the agent's page, which
// the agent could then no longer reach. Once per request, never while they type or hold the screen. It only shows
// the request: the answer stays theirs.
const RAISE_DELAY_MS = 15_000;
const RETRY_MS = 5000;
const TYPING_MS = 5000;
const WATCH_MS = 1000;
const GIVE_UP_MS = 30 * 60_000;
const MAX_REMEMBERED = 500;
const BROWSERS = /firefox|safari|chrom|brave|edge|vivaldi|opera|librewolf|epiphany|\barc\b|\bzen\b|^noyau\b/i;

// A window of a browser, or of Noyau's own app, showing Noyau: "Noyau", "Noyau — Mozilla Firefox", "Noyau - Google Chrome - Alex",
// and Safari's "Profile — Noyau". Never a terminal or a folder that merely has the word; a window with no page title is not told apart.
export function isNoyauWindow({ title = "", app = "", appId = "" }) {
  if ((app || appId) && !BROWSERS.test(app) && !/firefox|safari|chrom|brave|edge|vivaldi|opera|noyau/i.test(appId)) return false;
  const parts = String(title).replace(/^● /, "").split(/ [—–-] /).map((part) => part.replace(/^● /, ""));
  return parts[0] === "Noyau" || (/safari/i.test(`${app} ${appId}`) && parts.at(-1) === "Noyau");
}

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

  // The window the agent was on comes back once the person has answered.
  async function bringForward(driver) {
    const windows = driver?.windows ? await driver.windows().catch(() => []) : [];
    const front = windows.find((item) => item.isActive);
    const noyau = windows.find(isNoyauWindow);
    if (!noyau || !await driver.focusWindow?.(noyau.id).catch(() => false)) return null;
    return async () => { if (front && front.id !== noyau.id) await driver.focusWindow?.(front.id); };
  }

  // idleMs: how long since the person touched the computer, null when unknown: then nothing is brought in front of them.
  // The request is followed from the start, whether or not anything is brought forward: however it ends, answered or given up
  // on, the notification is taken back, and only once it has been posted.
  function watch({ key, sent, desktop, isPending, isHeld, idleMs, typingMs, onRestored }) {
    const until = now() + GIVE_UP_MS;
    let raising = null;
    let isOver = false;
    const stillWaits = () => Promise.resolve(isPending()).catch(() => true);
    const follow = async () => {
      const isAnswered = !await stillWaits();
      if (!isAnswered && now() <= until) return later(follow, watchMs);
      isOver = true;
      await sent;
      await notifier.dismiss?.(key);
      const restore = isAnswered ? await raising : null;
      if (!restore) return;
      await restore();
      onRestored();
    };
    const attempt = async () => {
      if (isOver || !await stillWaits()) return;
      const idle = await idleMs();
      if (await isHeld() || idle === null || idle < typingMs) return later(attempt, retryMs);
      if (isOver || !await stillWaits()) return;
      raising = bringForward(desktop()).catch(() => null);
    };
    later(follow, watchMs);
    later(attempt, raiseDelayMs);
  }

  return {
    // key names one request: it alerts once. Resolves with whether the computer's own notification went out.
    async raise({ key, kind, name, detail = "", url, desktop = () => null, isPending = () => false, isHeld = () => false, idleMs = () => notifier.idleMs(), typingMs = TYPING_MS, onRestored = () => {} }) {
      if (!isEnabled()) return { ok: false, reason: "off" };
      if (seen.has(key)) return { ok: !failure, repeated: true };
      seen.add(key);
      if (seen.size > MAX_REMEMBERED) seen.delete(seen.values().next().value);
      const sent = notify({ ...text(kind, { name, detail }), url, key });
      watch({ key, sent: sent.catch(() => {}), desktop, isPending, isHeld, idleMs, typingMs, onRestored });
      return sent;
    },
    test: (url) => notify({ ...text("test"), url, key: "test", mayAsk: true }),
    failure: () => failure,
    close() { for (const timer of timers) clearTimeout(timer); timers.clear(); },
  };
}
