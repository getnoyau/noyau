// SPDX-License-Identifier: AGPL-3.0-only
// What computer control still misses, one piece at a time, in the order a person fixes them. The one answer behind every page that says it
// (comments, settings, an agent that waits): read from the checks of computer control, never guessed.
const PERMISSION_LABEL = { screen: "Screen Recording", accessibility: "Accessibility" };
// A person switching a permission on sees it soon; once given, it is rarely asked again.
const ASK_AGAIN_MS = 15_000;
const TRUST_MS = 5 * 60_000;
const WAIT_MS = 4_000;

// action "computer": the set-up of computer control (COMPUTER_SETUP_URL). Nothing there helps a computer that cannot do it: only Noyau for Chrome is left.
const piece = (code, message, action = "computer") => ({ code, action, alsoAction: "chrome", message });

// The reasons the set-up window can do something about on Linux: it says what to accept, install or restart.
const SET_UP_HELPS = new Set(["wayland-consent", "wayland-deps", "wayland-extension", "wayland-extension-silent"]);

/** availability: ScreenControl.availability(). isShared: what refuses it is that others can write to the project. permissions: those of the macOS helper, null when unknown or when there is none; its `service` says why the helper would turn this server away. */
export function missingPiece({ availability, isOwner, isAllowed, isShared = false, permissions = null }) {
  const { available, reason, message, masterEnabled } = availability;
  if (!isOwner) return piece("screenNotOwner", "Computer control is reserved for the owner of this computer.", null);
  // Before the helper: installing it would not be enough.
  if (permissions?.service && (available || reason === "macos-helper")) return piece("screenService", "The Noyau service was created before the screen helper existed: update it in the set-up of computer control.");
  if (!available) return reason === "macos-helper" ? piece("screenHelper", message) : piece("screenUnavailable", message, SET_UP_HELPS.has(reason) ? "computer" : null);
  if (!masterEnabled) return piece("screenOff", "Computer control is turned off: turn it on first.");
  // "All my agents" never covers a project that other people can write to: only the project's own setting does.
  if (!isAllowed && isShared) return piece("screenShared", "This project is shared with other people, so All my agents does not cover it: allow computer control in this project's own settings.");
  if (!isAllowed) return piece("screenNotAllowed", "Computer control is not allowed for this project: allow all your agents, or only this project in its own settings.");
  const refused = permissions ? Object.keys(PERMISSION_LABEL).filter((name) => !permissions[name]) : [];
  if (refused.length) return piece("screenPermission", `The screen helper has no permission yet for ${refused.map((name) => PERMISSION_LABEL[name]).join(" and ")}: allow it in System Settings.`);
  return null;
}

/** The last known permissions of the macOS helper. Asking starts that application, so it is asked rarely, and never waited for long. */
export function createHelperPermissions({ status, now = () => Date.now(), waitMs = WAIT_MS }) {
  let known = null;
  let askedAt = -Infinity;
  let running = null;
  const ask = () => {
    askedAt = now();
    running = status().then((report) => {
      const service = report.service?.reason;
      known = service ? { ...report.permissions, service } : report.installed ? report.permissions : null;
    }, () => { known = null; }).finally(() => { running = null; });
    return running;
  };
  const isComplete = () => Boolean(known) && Object.keys(PERMISSION_LABEL).every((name) => known[name]);
  return {
    current: () => known,
    async refresh() {
      if (!running && now() - askedAt < (isComplete() ? TRUST_MS : ASK_AGAIN_MS)) return;
      let timer;
      await Promise.race([running || ask(), new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
      clearTimeout(timer);
    },
  };
}
