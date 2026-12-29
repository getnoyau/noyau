// SPDX-License-Identifier: AGPL-3.0-only
// A device signed out elsewhere must land on the sign-in screen, not keep knocking on a door that stays shut.
// The server closes its sockets with 4401; a socket that loses the code (iOS pinned socket) is caught by the next 401.
const SIGNED_OUT_CLOSE_CODE = 4401;
export const SIGNED_OUT_EVENT = "noyau:signed-out";

export function announceSignedOut(source) {
  globalThis.window?.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: source }));
}

/** True when this close means "signed out": the caller does not reconnect. */
export function closedBySignOut(event) {
  if (event?.code !== SIGNED_OUT_CLOSE_CODE) return false;
  announceSignedOut("socket");
  return true;
}
