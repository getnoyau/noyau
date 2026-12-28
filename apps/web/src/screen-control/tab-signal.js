// SPDX-License-Identifier: AGPL-3.0-only
// A request that waits is shown on the Noyau tab itself, which may be behind the page an agent put in front.
const MARK = "● ";
const DOT_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#f5a524"/></svg>')}`;

export function markTab(isWaiting, page = typeof document === "undefined" ? null : document) {
  if (!page) return;
  // A browser trims a title: on a page with none, the mark comes back without its space.
  const bare = page.title.replace(/^●\s*/, "");
  page.title = isWaiting ? `${MARK}${bare}` : bare;
  for (const link of page.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]')) {
    link.dataset.own ??= link.getAttribute("href") || "";
    link.setAttribute("href", isWaiting ? DOT_ICON : link.dataset.own);
  }
}
