// SPDX-License-Identifier: AGPL-3.0-only
// Messages waiting in the outbox while the live link is shut, sent by HTTP without ever being typed twice.
// A server that knows submitIds (server-types-once.js) types one once whichever way and however often it comes.
// An older one does not: a message it may already have is never sent again by itself.

// An error answer from the server itself: it did not take the message. A gateway's says nothing about that.
const isRefusal = (error) => Number(error?.status) >= 400 && ![502, 503, 504].includes(error.status);

export function rescueOutbox(box, { post, typesOnce, later, changed, release }) {
  const drop = (item) => { const at = box.items.indexOf(item); if (at >= 0) box.items.splice(at, 1); changed(box.items.length); };
  return Promise.all(box.items.map(async (item) => {
    const message = JSON.parse(item.raw);
    if (message.type !== "submit" || !message.submitId || item.isPosting) return;
    item.isPosting = true;
    const once = await typesOnce();
    // Not known: asked again later. Too old and already handed to the socket: left for the live link.
    if (once === null) { item.isPosting = false; later(); return; }
    if (!once && item.sentAt) { item.isPosting = false; return; }
    // The live link must not send it too while an old server may be taking it.
    item.isHeld = !once;
    try {
      await post(message.data, message.submitId, { steer: message.steer });
      drop(item);
    } catch (error) {
      if (!once && !isRefusal(error)) { drop(item); return; }
      const wasHeld = item.isHeld;
      item.isPosting = false;
      item.isHeld = false;
      if (wasHeld) release(item);
      later();
    }
  }));
}
