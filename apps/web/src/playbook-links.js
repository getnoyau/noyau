// SPDX-License-Identifier: AGPL-3.0-only
// A playbook run in a notification address (a browser ask from one of its agents): it travels with the view.
export const runTarget = (params) => (params.get("run") ? { run: params.get("run"), project: params.get("project"), browser: params.get("browser") } : {});
