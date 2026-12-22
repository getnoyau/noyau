// SPDX-License-Identifier: AGPL-3.0-only
// Does GNOME itself show a choice to shut down, restart or log out? No import: it is tested without a shell.
// Ids and the state of the shell's objects decide, never a translated name.
const ACTION_IDS = new Set(["power-off", "restart", "logout"]); // GNOME's systemActions.js
const DIALOG_CLOSED = 1; // State.CLOSED of GNOME's modalDialog.js
const APPLICATIONS = "applications"; // the search provider that also gives the actions above

const isShown = (dialog) => Boolean(dialog) && dialog.state !== DIALOG_CLOSED;

function known(value, what) {
  if (value === undefined || value === null) throw new Error(`Cannot read GNOME's ${what}`);
  return value;
}

/** `shell`: GNOME's ui/main.js. -> true, false, or null while a search is still running. Throws when what is open cannot be read. */
export function powerChoice(shell) {
  // Its countdown confirms by itself; it says "closed" only once it is gone.
  if (isShown(shell.endSessionDialog)) return true;
  if (shell.modalCount > 0) known(shell.endSessionDialog, "end of session dialog");
  const quick = shell.panel?.statusArea?.quickSettings;
  if (quick?.menu?.isOpen && known(quick._system?._systemItem?.menu?.isOpen, "power menu")) return true;
  if (!shell.overview?.visible) return false;
  const search = known(shell.overview.searchController?._searchResults, "search");
  if (!known(search._terms, "search").length) return false;
  const applications = known(known(search._providers, "search").find((provider) => provider.id === APPLICATIONS), "search");
  // Only this provider can give those actions: a slow one (files, software) is not waited for.
  if (known(search._startingSearch, "search") || known(applications.searchInProgress, "search")) return null;
  return known(search._results?.[APPLICATIONS], "search results").some((id) => ACTION_IDS.has(id));
}
