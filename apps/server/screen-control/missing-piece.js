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

/** availability: ScreenControl.availability(). permissions: those of the macOS helper, null when unknown or when there is none. */
export function missingPiece({ availability, isOwner, isAllowed, permissions = null }) {
  const { available, reason, message, masterEnabled } = availability;
  if (!isOwner) return piece("screenNotOwner", "Computer control is reserved for the owner of this computer.", null);
  if (!available) return reason === "macos-helper" ? piece("screenHelper", message) : piece("screenUnavailable", message, null);
  if (!masterEnabled) return piece("screenOff", "Computer control is turned off: turn it on first.");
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
    running = status().then((report) => { known = report.installed ? report.permissions : null; }, () => { known = null; }).finally(() => { running = null; });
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
