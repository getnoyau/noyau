// SPDX-License-Identifier: AGPL-3.0-only
// Some desktops log out by themselves a while after their dialog opens (MATE after 60 s, Cinnamon when set so), and the menu
// entry that opens it is not seen beforehand. So a dialog that shows after the agent's own press, without the founder's approval, is closed at once.
import { isPowerDialog } from "./power-choices.js";

// Long enough for a slow computer to show the dialog, far less than its countdown.
const WATCH_MS = 20_000;
const POLL_MS = 500;
// Before the screen is let go, what the last press opened gets this long to show.
const LAST_LOOK_MS = 2_000;
const CLOSE_SETTLE_MS = 400;
const MAX_TRIES = 3;

export const POWER_CLOSED = "Your last action opened a dialog that shuts down, restarts or logs out, and can confirm by itself: Noyau closed it. This action was not done: take a screenshot first. If ending the session is really what is wanted, run noyau-screen confirm system \"<what will happen>\", wait for the approval, then open the dialog again with --intent system.";
export const POWER_STILL_OPEN = "Your last action opened a dialog that shuts down, restarts or logs out, and Noyau could not close it. It can confirm by itself after a minute: press Escape now, which needs no confirmation, then take a screenshot.";

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class PowerGuard {
  // run(work): in turn with the agent's actions. isAgentTurn(): false once a person has the screen, the dialog is then theirs.
  constructor({ driver, now, run, isAgentTurn, onClosed }) {
    Object.assign(this, { driver, now, run, isAgentTurn, onClosed });
    this.leftAlone = new Set();
    this.pressedAtMs = -Infinity;
    this.isApproved = false;
    this.notice = "";
    this.timer = null;
    // Final: the screen was let go, whatever still ends afterwards.
    this.isEnded = false;
  }

  get isWatching() { return this.now() - this.pressedAtMs <= WATCH_MS; }

  // Before an action: a dialog that no press of the agent can have opened is the person's.
  seen(windows) {
    if (!this.isWatching) for (const window of windows) if (isPowerDialog(window)) this.leftAlone.add(window.id);
  }

  // After an action that pressed something, approved or not.
  pressed({ isApproved }) {
    if (this.isEnded || !this.driver.asksPowerInWindows) return;
    this.pressedAtMs = this.now();
    this.isApproved = isApproved;
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.isEnded) return;
    this.timer = setTimeout(async () => {
      await this.run(() => this.closeOpened()).catch(() => {});
      if (this.isWatching && this.isAgentTurn()) this.schedule();
    }, POLL_MS);
    this.timer.unref?.();
  }

  stop() {
    clearTimeout(this.timer);
    this.pressedAtMs = -Infinity;
  }

  async opened() {
    return (await this.driver.windows()).filter((window) => !window.isMinimized && isPowerDialog(window) && !this.leftAlone.has(window.id));
  }

  async closeOpened() {
    if (!this.isWatching || !this.isAgentTurn()) return;
    let dialogs = await this.opened();
    if (!dialogs.length) return;
    if (this.isApproved) {
      for (const { id } of dialogs) this.leftAlone.add(id);
      return;
    }
    for (let attempt = 0; dialogs.length && attempt < MAX_TRIES; attempt += 1) {
      if (!dialogs[0].isActive) {
        await this.driver.focusWindow(dialogs[0].id).catch(() => false);
        // Gone meanwhile: Escape would reach another window.
        dialogs = await this.opened();
        if (!dialogs.length) break;
      }
      if (!this.isAgentTurn()) return;
      await this.driver.press("Escape");
      await pause(CLOSE_SETTLE_MS);
      dialogs = await this.opened();
    }
    this.notice = dialogs.length ? POWER_STILL_OPEN : POWER_CLOSED;
    this.onClosed(!dialogs.length);
  }

  // What happened since the agent's last action, told once.
  takeNotice() {
    const { notice } = this;
    this.notice = "";
    return notice;
  }

  // The agent lets the screen go: nobody would be left to close what its last press opened.
  async finish() {
    this.isEnded = true;
    clearTimeout(this.timer);
    while (this.isWatching && this.isAgentTurn()) {
      await this.closeOpened().catch(() => {});
      if (this.now() - this.pressedAtMs >= LAST_LOOK_MS) break;
      await pause(POLL_MS);
    }
    this.stop();
  }
}
