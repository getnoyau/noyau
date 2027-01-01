// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { usePhone } from "../use-phone.js";
import { requestPinJump } from "./pin-jump-request.js";

const INLINE_PINS = 3;
const CHIP_SLOT = 150;

// Chips get at most half of the switcher row; the agent tabs keep the rest.
function useInlineCount(ref) {
  const [count, setCount] = useState(INLINE_PINS);
  useEffect(() => {
    const row = ref.current?.closest(".terminal-switcher-row") || ref.current?.parentElement;
    if (!row || typeof ResizeObserver !== "function") return undefined;
    const measure = () => setCount(Math.max(0, Math.min(INLINE_PINS, Math.floor((row.clientWidth / 2 - 48) / CHIP_SLOT))));
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    measure();
    return () => observer.disconnect();
  }, [ref]);
  return count;
}

// Discord-style pinned bar beside the agent switcher. The conversation owns the pins and
// broadcasts them (noyau:pins-changed); jumps and removals go back through window events.
export function PinnedStrip({ session, onReveal, isHiddenWhenEmpty = false }) {
  const [pins, setPins] = useState(() => (Array.isArray(session.pinnedMessages) ? session.pinnedMessages : []));
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const isPhone = usePhone();
  const roomFor = useInlineCount(wrap);
  // On a phone the row belongs to the agents: the pins stay behind their button until it is tapped.
  const inline = isPhone ? 0 : roomFor;
  useEffect(() => {
    setPins(Array.isArray(session.pinnedMessages) ? session.pinnedMessages : []);
    setOpen(false);
  }, [session.id]);
  useEffect(() => {
    const onPins = (event) => {
      if (event?.detail?.sessionId === session.id && Array.isArray(event.detail.pinnedMessages)) setPins(event.detail.pinnedMessages);
    };
    window.addEventListener("noyau:pins-changed", onPins);
    return () => window.removeEventListener("noyau:pins-changed", onPins);
  }, [session.id]);

  const canEdit = session.canEdit !== false;
  const label = tr("conversation.pinnedMessagesCount", pins.length);
  const jump = (pin) => {
    setOpen(false);
    onReveal?.();
    requestPinJump(session.id, pin);
  };
  const remove = (pin) => window.dispatchEvent(new CustomEvent("noyau:remove-pin", { detail: { sessionId: session.id, pinId: pin.id } }));
  const preview = (pin) => pin.preview || tr("conversation.pinnedMessage");

  if (isHiddenWhenEmpty && !pins.length) return null;
  return (
    <div className="terminal-pins-wrap" ref={wrap}>
      {pins.length > 0 && inline > 0 && (
        <div className="terminal-pins-inline" aria-label={label}>
          {pins.slice(0, inline).map((pin) => (
            <span key={pin.id} className="terminal-pin-chip">
              <button type="button" className="terminal-pin-chip-jump" title={preview(pin)} onClick={() => jump(pin)}>
                <AppIcon name="pin" size={11} />
                <span>{preview(pin)}</span>
              </button>
              {canEdit && <button type="button" className="terminal-pin-chip-rm" aria-label={tr("conversation.unpinMessage")} onClick={() => remove(pin)}>×</button>}
            </span>
          ))}
        </div>
      )}
      <button type="button" className={`terminal-pins-btn${pins.length > 0 ? " has-pins" : ""}${open ? " is-open" : ""}`} aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((prev) => !prev)}>
        <AppIcon name="pin" size={14} />
        {pins.length > 0 && <span>{pins.length}</span>}
      </button>
      {open && (
        <>
          <div className="terminal-pins-backdrop" onClick={() => setOpen(false)} />
          <div className="terminal-pins-popover" role="dialog" aria-label={label}>
            <div className="terminal-pins-popover-head">
              <strong><AppIcon name="pin" size={14} />{label}</strong>
              <button type="button" onClick={() => setOpen(false)} aria-label={tr("common.close")}><AppIcon name="close" size={14} /></button>
            </div>
            {pins.length === 0 ? (
              <p className="terminal-pins-empty">{tr("conversation.noPinnedMessagesYet")}</p>
            ) : (
              <ul className="terminal-pins-list">
                {pins.map((pin) => (
                  <li key={pin.id}>
                    <button type="button" className="terminal-pin-jump" onClick={() => jump(pin)}>
                      <span className="terminal-pin-who">{pin.direction === "in" ? tr("common.you") : session.name}</span>
                      <span className="terminal-pin-text">{preview(pin)}</span>
                    </button>
                    {canEdit && (
                      <button type="button" className="terminal-pin-remove" aria-label={tr("conversation.unpinMessage")} title={tr("conversation.unpinMessage")} onClick={() => remove(pin)}>
                        <AppIcon name="close" size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
