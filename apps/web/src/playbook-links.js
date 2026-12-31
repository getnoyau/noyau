// SPDX-License-Identifier: AGPL-3.0-only
// A playbook run in a notification address (a browser ask from one of its agents): it travels with the view.
// Same for the vault entry to complete (vault-entry-target.js) and for the item a plugin's notification opens in its page (plugins/frame-item.js).
export const runTarget = (params) => ({
  ...(params.get("run") ? { run: params.get("run"), project: params.get("project"), browser: params.get("browser") } : {}),
  ...(params.get("tab") ? { tab: params.get("tab"), entry: params.get("entry"), project: params.get("project") } : {}),
  ...(params.get("item") ? { item: params.get("item") } : {}),
});
