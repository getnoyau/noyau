// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Sent message the thread does not see arrive. Before: banner after 8 s based only on the message age, hence false
// positives (late transcript read, "working" state not yet reported) that appeared then disappeared,
// and a wait of several minutes before a click on "Unblock".
// Now: blockage confirmed by several signals, automatic retry on the server side, button only if it fails.

export const SUBMIT_WATCH = Object.freeze({
  checkAfterMs: 3000,    // a transcript read only counts if it starts at least 3 s after the send
  freshChecks: 2,        // two fresh reads without the message
  autoAfterMs: 8000,     // minimum age before the automatic retry
  idleForMs: 4000,       // agent idle for at least 4 s ("working" state is reported late)
  retryBusyMs: 8000,     // the server answered "busy": try again later
  maxAttempts: 2,
  manualAfterMs: 9000,   // retry done (Enter or resend) but message still absent: manual button
  deliveredGraceMs: 90_000, // the CLI received it (visible on screen): button only if nothing moves for 90 s
  showAfterMs: 1500,     // hysteresis: the banner only appears after 1.5 s of confirmed blockage
  hideAfterMs: 3000,     // and only disappears (unless the message arrived) after 3 s without blockage
});

const age = (item, now) => now - (item.createdAt || now);

/**
 * Decides, for the oldest pending message: automatic retry to launch, banner to offer, or nothing.
 * tracks[id] = { attempts, lastAt, outcome } (server answers); item.checks = fresh reads without the message.
 */
export function submitWatch(pending, { now = Date.now(), working = false, idleSince = 0, tracks = {}, unconfirmed = false } = {}, rules = SUBMIT_WATCH) {
  const item = (pending || []).filter((entry) => !entry.queuedItem).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0] || null;
  if (!item) return { item: null, auto: false, stuck: false, reason: "" };
  // The server found that the text stayed in the input despite its Enters: certain, say so.
  if (unconfirmed) return { item, auto: false, stuck: true, reason: "unconfirmed" };
  if (working) return { item, auto: false, stuck: false, reason: "working" };
  const track = tracks[item.id] || { attempts: 0, lastAt: 0, outcome: "" };
  const idle = now - (idleSince || now) >= rules.idleForMs;
  const confirmed = age(item, now) >= rules.autoAfterMs && (item.checks || 0) >= rules.freshChecks && idle;
  if (!confirmed) return { item, auto: false, stuck: false, reason: "waiting" };
  if (!track.attempts) return { item, auto: true, stuck: false, reason: "auto" };
  const since = now - (track.lastAt || now);
  if (!track.outcome) return since >= rules.manualAfterMs ? { item, auto: false, stuck: true, reason: "no-reply" } : { item, auto: false, stuck: false, reason: "auto-pending" };
  if (track.outcome === "busy") {
    if (since < rules.retryBusyMs) return { item, auto: false, stuck: false, reason: "busy" };
    return track.attempts < rules.maxAttempts ? { item, auto: true, stuck: false, reason: "auto" } : { item, auto: false, stuck: true, reason: "busy" };
  }
  if (track.outcome === "delivered" || track.outcome === "stopped") return since >= rules.deliveredGraceMs ? { item, auto: false, stuck: true, reason: "delivered" } : { item, auto: false, stuck: false, reason: "delivered" };
  // enter or resend: the retry was done; if the message stays absent, it passes to the person.
  return since >= rules.manualAfterMs ? { item, auto: false, stuck: true, reason: "auto-failed" } : { item, auto: false, stuck: false, reason: "auto-done" };
}

/**
 * Banner hysteresis: it only appears after `showAfterMs` of continuous blockage, and only disappears after
 * `hideAfterMs` without blockage, unless the message arrived (nothing pending anymore), which removes it at once.
 */
export function bannerHysteresis(previous, { stuck, hasItem, now = Date.now() }, rules = SUBMIT_WATCH) {
  const state = { visible: false, stuckSince: 0, clearSince: 0, ...previous };
  if (!hasItem) return { visible: false, stuckSince: 0, clearSince: 0 };
  if (stuck) {
    const stuckSince = state.stuckSince || now;
    return { visible: state.visible || now - stuckSince >= rules.showAfterMs, stuckSince, clearSince: 0 };
  }
  if (!state.visible) return { visible: false, stuckSince: 0, clearSince: 0 };
  const clearSince = state.clearSince || now;
  return now - clearSince >= rules.hideAfterMs ? { visible: false, stuckSince: 0, clearSince: 0 } : { visible: true, stuckSince: state.stuckSince, clearSince };
}

/** After a transcript read: a still-absent message gets a fresh read if the read started late enough. */
export function countFreshChecks(pending, refreshStartedAt, rules = SUBMIT_WATCH) {
  return (pending || []).map((item) => (refreshStartedAt - (item.createdAt || refreshStartedAt) >= rules.checkAfterMs ? { ...item, checks: (item.checks || 0) + 1 } : item));
}
