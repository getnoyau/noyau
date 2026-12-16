// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { findPinnedMessage, isPastPin, pinKey, pinPreview } from "../../../../packages/shared/pinned-messages.js";
import { tr } from "../i18n.js";
import { takePinJump } from "./pin-jump-request.js";

const FLASH_MS = 1_400;
const NOTICE_MS = 6_000;
const JUMP_TIMEOUT_MS = 20_000;

// Pins of the conversation: add, remove, and jump to one, reading older messages until it is found.
export function usePinnedMessages({ session, api, feed, messages, scrollRef, stickRef, onJumpStart, onError }) {
  const [jump, setJump] = useState(null);
  const [notice, setNotice] = useState("");
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  const onJumpStartRef = useRef(onJumpStart);
  onJumpStartRef.current = onJumpStart;

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("noyau:pins-changed", { detail: { sessionId: session.id, pinnedMessages: feed.pinnedMessages } }));
  }, [session.id, feed.pinnedMessages]);

  // Shows the new list at once, then the server's; puts the old one back on failure.
  const savePins = useCallback(async (nextPins, path, options) => {
    const previous = feedRef.current.pinnedMessages;
    feedRef.current.setPinnedMessages(nextPins);
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/pins${path}`, options);
      if (Array.isArray(result?.pinnedMessages)) feedRef.current.setPinnedMessages(result.pinnedMessages);
    } catch (failure) {
      feedRef.current.setPinnedMessages(previous);
      onError(failure?.message || tr("common.error"));
    }
  }, [api, session.id, onError]);

  const removePin = useCallback((pinId) => savePins(
    feedRef.current.pinnedMessages.filter((item) => item.id !== pinId),
    `/${encodeURIComponent(pinId)}`,
    { method: "DELETE" },
  ), [savePins]);

  const togglePin = useCallback((message) => {
    if (message.pinId) return removePin(message.pinId);
    const pin = { id: pinKey(message), at: message.at || null, direction: message.direction || "out", preview: pinPreview(message.text) };
    const { id: messageId, ...fields } = pin;
    return savePins(
      [{ ...pin, pinnedAt: new Date().toISOString() }, ...feedRef.current.pinnedMessages],
      "",
      { method: "POST", body: JSON.stringify({ messageId, ...fields }) },
    );
  }, [removePin, savePins]);

  useEffect(() => {
    setJump(null);
    setNotice("");
    const startJump = () => {
      const pin = takePinJump(session.id);
      if (!pin) return;
      onJumpStartRef.current?.();
      stickRef.current = false;
      setNotice("");
      setJump({ pin });
    };
    const onJump = (event) => { if (event.detail?.sessionId === session.id) startJump(); };
    const onRemove = (event) => { if (event.detail?.sessionId === session.id && event.detail.pinId) void removePin(event.detail.pinId); };
    startJump();
    window.addEventListener("noyau:jump-pin", onJump);
    window.addEventListener("noyau:remove-pin", onRemove);
    return () => { window.removeEventListener("noyau:jump-pin", onJump); window.removeEventListener("noyau:remove-pin", onRemove); };
  }, [session.id, removePin, stickRef]);

  // One step per render: each answer brings new messages, until the pin shows or is known to be gone.
  useEffect(() => {
    if (!jump) return;
    const message = findPinnedMessage(jump.pin, messages);
    if (message) {
      if (!revealMessage(scrollRef.current, message.stableId, stickRef)) setNotice(tr("conversation.pinnedMessageGone"));
      setJump(null);
      return;
    }
    if (feed.isLoadingOlder) return;
    if (feed.olderMessages > 0 && !isPastPin(jump.pin, messages)) { feed.showManyOlder(); return; }
    if (jump.isSearching) return;
    const searching = { ...jump, isSearching: true };
    // Set now, not at the next render: the answer can come first.
    jumpRef.current = searching;
    setJump(searching);
    const giveUp = (text) => { if (jumpRef.current === searching) { setNotice(text); setJump(null); } };
    feed.loadPinWindow(jump.pin.id).then(
      (found) => { if (!findPinnedMessage(jump.pin, found)) giveUp(tr("conversation.pinnedMessageGone")); },
      () => giveUp(tr("conversation.pinnedMessageLoadFailed")),
    );
  }, [jump, messages, feed.isLoadingOlder, feed.olderMessages]); // eslint-disable-line react-hooks/exhaustive-deps

  const isJumping = Boolean(jump);
  useEffect(() => {
    if (!isJumping) return undefined;
    const timer = setTimeout(() => { setJump(null); setNotice(tr("conversation.pinnedMessageLoadFailed")); }, JUMP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isJumping]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return { togglePin, pinNotice: notice };
}

function revealMessage(feedElement, stableId, stickRef) {
  const target = feedElement?.querySelector(`[data-chat-id="${CSS.escape(stableId)}"]`);
  if (!target) return false;
  stickRef.current = false;
  // Not smooth: leaving the bottom slowly would glue the feed back to it, and the next output would undo the jump.
  target.scrollIntoView({ behavior: "instant", block: "center" });
  target.classList.add("is-pin-flash");
  setTimeout(() => target.classList.remove("is-pin-flash"), FLASH_MS);
  return true;
}
