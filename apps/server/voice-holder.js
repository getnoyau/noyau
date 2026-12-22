// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from "node:async_hooks";

// The machine recognises one voice at a time. The holder is the account AND the client (one tab, window or app,
// identified by an id it draws at load) that started it: a dictation belongs to that client alone, so starting it on
// the desktop never turns it on, shows it or writes text on the same person's other devices.
const CLIENT_GONE_GRACE_MS = 15_000;
const MAX_CLIENT_ID_LENGTH = 64;

export const voiceClientId = (value) => (typeof value === "string" ? value.slice(0, MAX_CLIENT_ID_LENGTH) : "");

export function createVoiceHolder({ state, stop, broadcast, dropSockets = () => {}, hasListener = () => true, goneGraceMs = CLIENT_GONE_GRACE_MS }) {
  let profileId = null;
  let clientId = null;
  // The client whose voice was taken by another one, until it takes it back.
  let movedFrom = null;
  const addressed = new AsyncLocalStorage();

  const isBusy = () => { const now = state(); return Boolean(now.listening || now.dictation); };
  // Hands-free commands on the host's own microphone concern the whole account; everything else stays in its client.
  const isScoped = () => { const now = state(); return Boolean(now.dictation || now.source === "browser"); };
  const isHolder = (profile, client) => profile === profileId && (clientId === null || client === clientId);

  return {
    profileId: () => profileId,
    clientId: () => clientId,
    isBusy,
    isHolder,
    // Who hears voice events: { profileId, clientId }, clientId null for every client of the account.
    audience: () => addressed.getStore() || { profileId, clientId: isScoped() ? clientId : null },

    // Keeps who hears the voice now: what takes time (the last sentence, a card to confirm) still reaches that window alone
    // after the microphone stopped or moved.
    keepAudience() {
      const target = this.audience();
      return (run) => addressed.run(target, run);
    },

    // A request this client sent before it learned that the voice moved must not take it back.
    hasLost: (profile, client) => movedFrom !== null && movedFrom.profileId === profile && movedFrom.clientId === client,

    // Takes the voice for this account. Passing a client also moves it from the account's previous client, which is told it is off.
    claim(profile, client = null) {
      if (profileId && profileId !== profile && isBusy()) throw Object.assign(new Error("Voice control is already in use by another account on this machine."), { statusCode: 409 });
      if (client !== null && profileId === profile && clientId !== null && clientId !== client && isBusy()) {
        const previous = clientId;
        const audience = { profileId: profile, clientId: isScoped() ? previous : null };
        broadcast({ type: "state", state: stop() }, audience);
        dropSockets(profile, previous);
        movedFrom = { profileId: profile, clientId: previous };
      }
      if (profileId !== profile) clientId = null;
      profileId = profile;
      if (client !== null) clientId = client;
      if (client !== null && this.hasLost(profile, client)) movedFrom = null;
    },

    // What a client may see: the real state for the holder, "off" for everyone else.
    view(profile, client) {
      if (profileId && profileId !== profile && isBusy()) return { enabled: false, listening: false, busy: true };
      if (isScoped() && !isHolder(profile, client)) return { enabled: false, listening: false, dictation: null, partial: "", lastHeard: null, lastAction: null, error: null };
      return state();
    },

    // The host microphone must not keep dictating for a closed tab, which nobody could see or stop.
    clientGone(profile, client) {
      if (!isHolder(profile, client)) return;
      setTimeout(() => {
        const now = state();
        if (!isHolder(profile, client) || !now.dictation || now.source !== "local" || hasListener(profile, client)) return;
        broadcast({ type: "state", state: stop() });
      }, goneGraceMs).unref?.();
    },
  };
}
