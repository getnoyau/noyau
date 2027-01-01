// SPDX-License-Identifier: AGPL-3.0-only
// Keeps a thread on its last message while its content changes height, unless the reader has moved up.
const AT_END_PX = 2;
const NEAR_END_PX = 120;

const distanceToEnd = ({ scrollTop, scrollHeight, clientHeight }) => scrollHeight - scrollTop - clientHeight;

/**
 * Does the thread still follow its end after this scroll?
 * @param {{ scrollTop: number, scrollHeight: number, clientHeight: number }} box
 * @param {{ isFollowing: boolean, isByReader: boolean, lastTop: number, lastHeight: number }} before
 */
export function followsAfterScroll(box, { isFollowing, isByReader, lastTop, lastHeight }) {
  const distance = distanceToEnd(box);
  // Content that gets shorter moves the thread up by itself, and leaves it at its very end.
  if (distance <= AT_END_PX) return true;
  // Any upward move by the reader counts, even near the end: otherwise streaming output snaps them back.
  if (isFollowing) return !(isByReader && box.scrollTop < lastTop - 1);
  // Back near the end by a move down. When the content changed too, the browser only kept the reader's place.
  return distance < NEAR_END_PX && box.scrollTop > lastTop && box.scrollHeight === lastHeight;
}

/** Follows the end of the feed whatever changes its height: a message, an image, a font or a style that arrives late. */
export function followEnd(feed, isFollowing) {
  let frame = 0;
  const follow = () => { if (isFollowing() && distanceToEnd(feed) > 1) feed.scrollTop = feed.scrollHeight; };
  const followSoon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; follow(); }); };
  // The feed keeps its own size when its content grows: each child is watched too, before the screen is painted.
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(follow) : null;
  const watched = new Set();
  const watchChildren = () => {
    for (const child of watched) if (child.parentNode !== feed) { resize?.unobserve(child); watched.delete(child); }
    for (const child of feed.children) if (!watched.has(child)) { resize?.observe(child); watched.add(child); }
  };
  const mutations = new MutationObserver(() => { watchChildren(); followSoon(); });
  mutations.observe(feed, { childList: true, subtree: true, characterData: true });
  resize?.observe(feed);
  watchChildren();
  feed.addEventListener("load", followSoon, true);
  // What arrived under the finger is followed once it is lifted.
  feed.addEventListener("touchend", followSoon);
  return () => {
    cancelAnimationFrame(frame);
    mutations.disconnect();
    resize?.disconnect();
    feed.removeEventListener("load", followSoon, true);
    feed.removeEventListener("touchend", followSoon);
  };
}
