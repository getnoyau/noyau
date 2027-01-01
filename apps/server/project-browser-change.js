// SPDX-License-Identifier: AGPL-3.0-only
// A project's own Google Chrome: created by its owner in Noyau, or by their tap on the card of an agent that asked for it (change-requests.js).
import { commentingAccounts } from "./comments/browser-accounts.js";
import { changeError as fail, isPlain, nothingToChange, onlyKnown, outdatedEffect } from "./change-input.js";

// Computer control that only waits for a setting does not keep a project from having its browser.
export const isAvailable = (missing) => !missing || missing.isUnavailable === false;

export class ProjectBrowserChange {
  // computerMissing(): null, or what computer control misses, with isUnavailable when this computer cannot be controlled at all.
  // isOwner(projectId, profileId): the computer's owner, on a project of theirs. Nobody else has such a browser.
  constructor({ browsers, comments, projectName, computerMissing, isOwner }) {
    Object.assign(this, { browsers, comments, projectName, computerMissing, isOwner });
  }

  // What keeps this computer from having one, one thing at a time: Chrome first, then computer control (screen-control/missing-piece.js).
  async missing() {
    if (!this.browsers.binary) return { code: "chromeUnsupported", action: null, message: "A browser of its own is not available on this computer yet." };
    if (!await this.browsers.isInstalled()) return { code: "chromeAbsent", action: null, message: "Google Chrome is not installed on this computer." };
    return this.computerMissing();
  }

  // Nothing to choose: which pages open there stays the person's setting.
  read(input = {}) {
    if (!isPlain(input)) throw fail("A project browser is asked without options.");
    onlyKnown(input, [], "A project browser");
    return {};
  }

  async describe(projectId, profileId) {
    return { isAvailable: isAvailable(await this.missing()) && this.isOwner(projectId, profileId), isCreated: this.browsers.has(projectId) };
  }

  async plan(projectId, _args, { profileId }) {
    if (!this.isOwner(projectId, profileId)) throw fail("A project's browser is reserved for the computer owner.", 403, "not-computer-owner");
    const missing = await this.missing();
    if (!isAvailable(missing)) throw fail(missing.message, 409, "not-available");
    if (this.browsers.has(projectId)) throw nothingToChange("This project already has its own browser.");
    return { accounts: commentingAccounts(this.comments.state(projectId).networks).map(({ label, account }) => ({ network: label, account })) };
  }

  async apply(projectId, args, { profileId, isExpected }) {
    const effect = await this.plan(projectId, args, { profileId });
    if (!isExpected(effect)) throw outdatedEffect(effect);
    await this.create(projectId);
  }

  async create(projectId) {
    if (this.browsers.has(projectId)) return;
    await this.browsers.create(projectId, { name: this.projectName(projectId) });
    // What was checked in the person's browser says nothing of this one.
    await this.comments.forgetAccountChecks(projectId);
  }
}
