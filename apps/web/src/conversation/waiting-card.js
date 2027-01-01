// SPDX-License-Identifier: AGPL-3.0-only
// A conversation opened from a link shows the card that waits for the person, wherever it sits in the thread.
import { useEffect } from "react";

const WANTED_MS = 15_000;
// Messages and cards load apart: the card keeps its place on screen until the thread has settled.
const SETTLE_MS = 2_000;
const MARGIN_PX = 16;
const WAITING = ".pane-prompt, .agent-chat-secret-card, .agent-chat-plan-card, .claude-sign-in, .terminal-menu-card, .computer-setup-card";
const READER_MOVES = ["wheel", "touchstart", "pointerdown", "keydown"];

let wanted = null;

export function wantWaitingCard(sessionId) {
  wanted = { sessionId, untilMs: Date.now() + WANTED_MS };
  window.dispatchEvent(new Event("noyau:show-waiting-card"));
}

/** Scroll position that shows the card, or null when it is in view already. A card taller than the feed shows its top. */
export function scrollTopForCard(feed, card) {
  const top = card.top - feed.top;
  const room = feed.height - card.height;
  if (room >= 0 ? top >= 0 && top <= room : Math.abs(top - MARGIN_PX) < 2) return null;
  return feed.scrollTop + top - Math.max(MARGIN_PX, room / 2);
}

function showCard(feed, stickRef) {
  // The engine's own prompt stops the agent: it comes before a request that can wait.
  const card = feed.querySelector(".pane-prompt") || feed.querySelector(WAITING);
  if (!card) return false;
  const box = feed.getBoundingClientRect();
  const { top, height } = card.getBoundingClientRect();
  const next = scrollTopForCard({ top: box.top, height: box.height, scrollTop: feed.scrollTop }, { top, height });
  if (next !== null) { stickRef.current = false; feed.scrollTop = next; }
  return true;
}

export function useWaitingCardInView(sessionId, feedRef, stickRef) {
  useEffect(() => {
    let stop = () => {};
    const start = () => {
      const feed = feedRef.current;
      if (!feed || wanted?.sessionId !== sessionId) return;
      const { untilMs } = wanted;
      wanted = null;
      stop();
      let frame = 0;
      let settle = 0;
      const show = () => { frame = 0; if (showCard(feed, stickRef)) settle ||= setTimeout(() => stop(), SETTLE_MS); };
      const showSoon = () => { frame ||= requestAnimationFrame(show); };
      const changes = new MutationObserver(showSoon);
      const limit = setTimeout(() => stop(), Math.max(0, untilMs - Date.now()));
      stop = () => {
        changes.disconnect();
        cancelAnimationFrame(frame);
        clearTimeout(settle);
        clearTimeout(limit);
        for (const name of READER_MOVES) feed.removeEventListener(name, stop);
        stop = () => {};
      };
      for (const name of READER_MOVES) feed.addEventListener(name, stop, { passive: true });
      changes.observe(feed, { childList: true, subtree: true });
      showSoon();
    };
    start();
    window.addEventListener("noyau:show-waiting-card", start);
    return () => { window.removeEventListener("noyau:show-waiting-card", start); stop(); };
  }, [sessionId, feedRef, stickRef]);
}
