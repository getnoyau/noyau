// SPDX-License-Identifier: AGPL-3.0-only
// What the screen may touch where projects have browsers of their own (project-browser.js).
import { isSamePage } from "./comments/account-browser.js";
import { isOnNetwork } from "./comments/account-readers.js";
import { COMMENT_NETWORKS } from "../../packages/shared/comment-networks.js";
import { UNKNOWN, isChrome } from "./project-browser.js";
import { isWriting } from "./screen-control/tidy.js";

export const ANOTHER_PROJECT = "This window is another project's browser: nothing is done there.";
export const OWN_ONLY = "This project has its own browser: the comment is typed and sent there only. Nothing was done.";
export const UNPROVEN = "Whose browser this window is could not be read: nothing is done in it. Try again.";
export const NOT_YOUR_PAGE = "In the project's browser, write only in a page you opened: open it with the open command.";

// -> the sentence that refuses an action on these windows, "" when it may go on.
export async function refusedInBrowser({ browsers, projectId, targets, action, isCommentWork, hasOpened }) {
  if (targets.some((window) => isChrome(window) && (window.project === undefined || window.project === UNKNOWN))) return UNPROVEN;
  if (targets.some((window) => window.project && window.project !== projectId)) return ANOTHER_PROJECT;
  if (!browsers.has(projectId)) return "";
  if (!targets.every((window) => window.project === projectId)) return isCommentWork ? OWN_ONLY : "";
  // A page neither the agent nor Noyau opened is the person's.
  return isWriting(action) && !await hasOpened(targets[0]) ? NOT_YOUR_PAGE : "";
}

// What goes to a project's browser without being asked for: its comments and the social sites.
export const isSocialSite = (url) => Object.keys(COMMENT_NETWORKS).some((network) => isOnNetwork(network, url));

// A site may rewrite its address once shown (a post's other form, a query): the same post or path is the same page.
export function isOpenedAddress(entry, shown) {
  if (isSamePage(shown, entry)) return true;
  try { const [one, two] = [entry, shown].map((value) => new URL(value)); return one.origin === two.origin && one.pathname.replace(/\/$/, "") === two.pathname.replace(/\/$/, ""); } catch { return false; }
}
