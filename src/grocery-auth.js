// SPDX-License-Identifier: AGPL-3.0-only
import { sessionToken } from "./session-token.js";

// The grocery client must use the same authenticated session as the rest of Noyau: the cookie on the web, the bearer in the native app.
export function grocerySessionHeaders(profileId, storage = globalThis.localStorage, native) {
  const token = sessionToken(storage, native);
  return { 'Content-Type': 'application/json', ...(profileId ? { 'X-Noyau-Profile': profileId } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}
