// SPDX-License-Identifier: AGPL-3.0-only
// group-servers-native.js, loaded only when a phone needs it: browsers never pay for it at start.
export const followServerGroup = (options) => import("./group-servers-native.js").then((module) => module.followServerGroup(options)).catch(() => false);
