// SPDX-License-Identifier: AGPL-3.0-only
// What the screen may touch where projects have browsers of their own (project-browser.js).
import { isOnNetwork } from "./comments/account-readers.js";
import { COMMENT_NETWORKS, parsePostUrl } from "../../packages/shared/comment-networks.js";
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

// The post an address names, with its site; null when it is no post.
export function postOf(address) {
  for (const network of Object.keys(COMMENT_NETWORKS)) {
    const key = parsePostUrl(network, address)?.key;
    if (key) return `${network} ${key}`;
  }
  return null;
}

// A site may rewrite its address once shown. A post is known by its key alone (the query can name it); the path only
// says two addresses are one page when neither is a post.
export function isOpenedAddress(entry, shown) {
  const [one, two] = [entry, shown].map(postOf);
  if (one || two) return one === two;
  try { const [first, second] = [entry, shown].map((value) => new URL(value)); return first.origin === second.origin && first.pathname.replace(/\/$/, "") === second.pathname.replace(/\/$/, ""); } catch { return false; }
}
