// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a Claude agent is told instead of Claude in Chrome, the same words in its instructions and from its `chrome` command.
const OWN_CHROME = "noyau-browser open <url> --chrome";

/** Claude Code turns Claude in Chrome off with a long-lived token: that sign-in may only talk to the model. */
export const CHROME_UNSUPPORTED = `Claude in Chrome does not work with this Claude account's long-lived sign-in, and restarting changes nothing: use no Chrome tool. Run ${OWN_CHROME}, it opens the page in the founder's own signed-in Chrome.`;

/** Computer control is on for this agent. */
export const SCREEN_FIRST = `Computer control is on for you and replaces Claude in Chrome: use no Chrome tool. Run ${OWN_CHROME}: it drives the founder's real, signed-in Chrome with the mouse and keyboard. For what it misses (popups, dropdown menus, system dialogs), use the noyau-desktop tools or noyau-screen.`;
