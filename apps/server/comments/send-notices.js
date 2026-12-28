// SPDX-License-Identifier: AGPL-3.0-only
// A comment being sent in the person's Chrome, shown in every open Noyau window: what comes next, 3 seconds before, with a Stop.
// It is the only one that names the comment. While an agent works on the screen, that one has its own banner, and this one shows for the 3 seconds only.
import { StopWindow } from "../screen-control/stop-window.js";

const LABELS = { type: "type the comment", publish: "publish the comment" };
const REFRESH_MS = 1_000;
const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

export class SendNotices {
  // describe(lease) -> { projectName, networkLabel, title }; isOnScreen(sessionId): the screen's own banner shows this agent;
  // onStop(lease): the person stopped this comment.
  // covers(lease): the comments this banner stops, those whose press the server itself makes.
  constructor({ leases, describe, isOnScreen = () => false, covers = () => true, onStop, windowMs, now }) {
    Object.assign(this, { leases, describe, isOnScreen, covers, onStop });
    this.windowOptions = { ...(windowMs ? { windowMs } : {}), ...(now ? { now } : {}) };
    // profileId -> { lease, step, window, queue, listeners }: one announcement at a time, so Stop is for the one shown.
    this.profiles = new Map();
  }

  of(profileId) {
    const key = String(profileId || "");
    if (!this.profiles.has(key)) {
      const profile = { lease: null, step: "", queue: Promise.resolve(), listeners: new Set() };
      profile.window = new StopWindow({ ...this.windowOptions, onChange: () => this.tell(key) });
      this.profiles.set(key, profile);
    }
    return this.profiles.get(key);
  }

  // What the banner has to know now, or null. isQuiet: nothing to show yet.
  active(profileId) {
    const { lease, step, window } = this.of(profileId);
    const pendingStop = window.view();
    const shown = pendingStop ? lease : this.leases.list(profileId).find((item) => item.sessionId && !item.isStopped && this.covers(item));
    if (!shown) return null;
    // On the screen, whose own banner says who has it, this one waits for the 3 seconds: told before, or the page would learn of them too late.
    const isQuiet = !pendingStop && this.isOnScreen(shown.sessionId);
    return { isQuiet, cardId: shown.cardId, sessionId: shown.sessionId, account: shown.account, ...this.describe(shown), pendingStop, step: pendingStop ? step : "" };
  }

  // Resolves once the 3 seconds passed. Throws when the person stopped it, or when it could not be shown: then nothing is sent.
  announce(lease, step) {
    const profile = this.of(lease.profileId);
    const run = profile.queue.then(async () => {
      if (!this.leases.current(lease)) throw fail("This comment is no longer claimed: nothing is sent.", 409, "claimOver");
      Object.assign(profile, { lease, step });
      const isStopped = await profile.window.run(LABELS[step] || step);
      this.tell(lease.profileId);
      if (isStopped) throw fail("The person stopped this comment: nothing was sent, and it waits for them. Go on with the next one, or end the round.", 409, "stoppedByPerson");
    });
    profile.queue = run.catch(() => {});
    return run;
  }

  // At any moment of the claim, not only in the 3 seconds.
  stop(profileId, cardId) {
    const { lease, window } = this.of(profileId);
    const target = this.leases.list(profileId).find((item) => item.cardId === cardId && item.sessionId && this.covers(item));
    if (!target) throw fail("This comment is already over.", 404, "claimOver");
    if (lease?.cardId === cardId) window.stop();
    this.onStop(target);
    this.tell(profileId);
    return { ok: true };
  }

  tell(profileId) {
    const { listeners } = this.of(profileId);
    if (!listeners.size) return;
    const state = this.active(profileId);
    for (const listener of listeners) listener(state);
  }

  // The start and the end of a claim are seen by looking again; an announcement is told at once.
  subscribe(profileId, listener) {
    const { listeners } = this.of(profileId);
    let last = "";
    const send = (state) => { const next = JSON.stringify(state); if (next !== last) { last = next; listener(state); } };
    listeners.add(send);
    send(this.active(profileId));
    const timer = setInterval(() => send(this.active(profileId)), REFRESH_MS);
    timer.unref?.();
    return () => { clearInterval(timer); listeners.delete(send); };
  }
}
