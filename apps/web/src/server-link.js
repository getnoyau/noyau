// SPDX-License-Identifier: AGPL-3.0-only
// What the app knows about its link to the server, shared by the version check (the probe), the API reads and the sockets.
export const RECONNECT_NOW_EVENT = "noyau:reconnect-now";
export const PROBE_TIMEOUT_MS = 5_000;
// Only a last resort: a lost link is noticed by the probe long before, and some reads (large diffs, scans) are slow.
export const REQUEST_TIMEOUT_MS = 120_000;
const STALE_READ_MS = 8_000;
// Asked again at once, a read would inherit the half-open connection of the one it replaces: the browser keeps as many as it has waiting requests.
const RESTART_PAUSE_MS = 250;

const reads = new Set();

// Every socket and poller that lost the server tries again at once instead of waiting for its own backoff.
export function reconnectNow() { window.dispatchEvent(new Event(RECONNECT_NOW_EVENT)); }

// Browsers allow six HTTP/1.1 connections per server: reads stuck on dead ones would keep new requests waiting.
export function abortStaleReads({ olderThanMs = STALE_READ_MS, now = Date.now() } = {}) {
  for (const read of [...reads]) if (now - read.startedAt >= olderThanMs) read.abort();
}

// The link is back: what was asked on the old connections may never be answered, so it is asked again on new ones.
export function restartReads() { for (const read of [...reads]) read.restart(); }

// Runs a request that cannot hang for ever. A timeout or an abort of ours is a network failure; the caller's own abort stays its own.
export async function boundedRequest(run, { signal, timeoutMs = REQUEST_TIMEOUT_MS, isRead = true } = {}) {
  const startedAt = Date.now();
  let controller = null;
  let isLost = false;
  let isRestarting = false;
  const request = { startedAt, abort: () => { isLost = true; controller.abort(); }, restart: () => { isRestarting = true; controller.abort(); } };
  const forward = () => controller.abort(signal.reason);
  const timer = setTimeout(request.abort, timeoutMs);
  signal?.addEventListener("abort", forward, { once: true });
  if (isRead) reads.add(request);
  try {
    for (;;) {
      controller = new AbortController();
      isRestarting = false;
      if (isLost) throw new TypeError("Failed to fetch");
      if (signal?.aborted) forward();
      try { return await run(controller.signal); } catch (error) {
        if (isLost) throw new TypeError("Failed to fetch");
        if (!isRestarting || signal?.aborted) throw error;
        await new Promise((resolve) => setTimeout(resolve, RESTART_PAUSE_MS));
      }
    }
  } finally { clearTimeout(timer); reads.delete(request); signal?.removeEventListener("abort", forward); }
}

// A captive portal answers 200 with its own page: that is not the server.
export async function askVersion(fetcher = fetch) {
  const response = await fetcher("/version.json", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (response.ok && !/json/i.test(response.headers.get("content-type") || "")) throw new TypeError("Failed to fetch");
  return response;
}

// Asks the server for its version until it answers, faster while it does not. One question at a time, each with a deadline.
export function createServerProbe({ ask, onLost, onBack, onAnswer, abortReads = abortStaleReads, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, isHidden = () => document.hidden, pollMs = 10_000, retryMs = 3_000, lostAfterMs = 12_000, lostAfterFailures = 3 }) {
  let failures = 0; let failingSince = 0; let running = null; let timer = null; let isStopped = false;
  const plan = (ms) => { clearTimer(timer); if (!isStopped) timer = setTimer(() => { if (isHidden()) plan(pollMs); else void check(); }, ms); };
  const probe = async () => {
    let response;
    try { response = await ask(); } catch {
      if (isStopped) return false;
      failures += 1; failingSince ||= now();
      // One failure can be a single dead connection; two in a row mean the older reads are lost as well.
      if (failures >= 2) abortReads();
      if (failures >= lostAfterFailures && now() - failingSince >= lostAfterMs) onLost();
      plan(failures === 1 ? retryMs / 3 : retryMs);
      return false;
    }
    if (isStopped) return true;
    const wasFailing = failures > 0;
    failures = 0; failingSince = 0;
    plan(pollMs);
    if (wasFailing) onBack();
    await onAnswer(response);
    return true;
  };
  const check = () => { running ||= probe().finally(() => { running = null; }); return running; };
  return { check, stop() { isStopped = true; clearTimer(timer); } };
}
