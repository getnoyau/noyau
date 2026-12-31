// SPDX-License-Identifier: AGPL-3.0-only
// On a phone the pill, folded or opened to its one line, takes its own thin row under the header of the view, so that it covers no text.
import React, { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "../use-phone.js";
import "./pill-slot.css";

const PHONE = "(max-width: 640px)";
let slots = [];
const listeners = new Set();
const publish = (next) => { slots = next; for (const listener of listeners) listener(); };
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

export function ScreenPillSlot() {
  const [node, setNode] = React.useState(null);
  useEffect(() => {
    if (!node) return undefined;
    publish([...slots, node]);
    return () => publish(slots.filter((item) => item !== node));
  }, [node]);
  return <div className="nyds-pill-slot" ref={setNode} />;
}

// In the slots of the headers on a phone; where no view offers one, and on a computer, it floats.
export function PlacedPill({ children }) {
  const places = useSyncExternalStore(subscribe, () => slots);
  const isPhone = useMediaQuery(PHONE);
  if (!isPhone || !places.length) return children;
  return places.map((node, index) => createPortal(children, node, `pill-${index}`));
}
