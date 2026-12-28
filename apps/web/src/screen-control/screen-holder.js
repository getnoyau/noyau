// SPDX-License-Identifier: AGPL-3.0-only
// Which agent has the screen, and whether the person put its sign away: for this turn on the screen only, kept over a reload.
import { useSyncExternalStore } from "react";

const HIDDEN_KEY = "noyau.screen-banner-hidden";
const listeners = new Set();
let holder = { sessionId: null, turn: "", isHidden: false };

const read = () => { try { return localStorage.getItem(HIDDEN_KEY) || ""; } catch { return ""; } };
const write = (value) => { try { if (value) localStorage.setItem(HIDDEN_KEY, value); else localStorage.removeItem(HIDDEN_KEY); } catch { /* private window: hidden until the reload */ } };

export const turnOf = (active) => (active ? `${active.sessionId}:${active.since || 0}` : "");

function publish(next) {
  if (next.sessionId === holder.sessionId && next.turn === holder.turn && next.isHidden === holder.isHidden) return;
  holder = next;
  for (const listener of listeners) listener();
}

export function publishScreenHolder(active) {
  const turn = turnOf(active);
  publish({ sessionId: active?.sessionId || null, turn, isHidden: Boolean(turn) && (read() === turn || (holder.turn === turn && holder.isHidden)) });
}

export function setScreenSignHidden(isHidden) {
  write(isHidden ? holder.turn : "");
  publish({ ...holder, isHidden });
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useScreenHolder = () => useSyncExternalStore(subscribe, () => holder);
