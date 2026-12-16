// SPDX-License-Identifier: AGPL-3.0-only
const PENDING_JUMP_MS = 5_000;
let pendingJump = null;

// From the terminal view the conversation is not mounted yet: the request waits for it.
export function requestPinJump(sessionId, pin) {
  pendingJump = { sessionId, pin, until: Date.now() + PENDING_JUMP_MS };
  window.dispatchEvent(new CustomEvent("noyau:jump-pin", { detail: { sessionId, pinId: pin.id } }));
}

export function takePinJump(sessionId) {
  if (pendingJump?.sessionId !== sessionId) return null;
  const { pin, until } = pendingJump;
  pendingJump = null;
  return until < Date.now() ? null : pin;
}
