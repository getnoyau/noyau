// SPDX-License-Identifier: AGPL-3.0-only
// What the screen may touch where projects have browsers of their own (project-browser.js).
import { isWriting } from "./screen-control/tidy.js";

export const ANOTHER_PROJECT = "This window is another project's browser: nothing is done there.";
export const OWN_ONLY = "This project has its own browser: the comment is typed and sent there only. Nothing was done.";
export const NOT_YOUR_PAGE = "In the project's browser, write only in a page you opened: open it with the open command.";

// -> the sentence that refuses an action on these windows, "" when it may go on.
export async function refusedInBrowser({ browsers, projectId, targets, action, isCommentWork, hasOpened }) {
  if (targets.some((window) => window.project && window.project !== projectId)) return ANOTHER_PROJECT;
  if (!browsers.has(projectId)) return "";
  if (!targets.every((window) => window.project === projectId)) return isCommentWork ? OWN_ONLY : "";
  // A page neither the agent nor Noyau opened is the person's.
  return isWriting(action) && !await hasOpened(targets[0]) ? NOT_YOUR_PAGE : "";
}
