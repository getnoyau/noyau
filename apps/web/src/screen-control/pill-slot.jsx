// SPDX-License-Identifier: AGPL-3.0-only
// On a phone the sign of the agent on the screen is one small button inside the header of the view: it takes no row of its own.
import React, { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import "./pill-slot.css";

let slots = [];
const listeners = new Set();
const publish = (next) => { slots = next; for (const listener of listeners) listener(); };
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const isShown = (node) => node.getClientRects().length > 0;

export function ScreenPillSlot() {
  const [node, setNode] = useState(null);
  useEffect(() => {
    if (!node) return undefined;
    publish([...slots, node]);
    return () => publish(slots.filter((item) => item !== node));
  }, [node]);
  return <span className="nyds-pill-slot" ref={setNode} />;
}

// In the header of every phone view; where the view on screen offers none, it floats: the way to Stop never goes away.
export function PhoneSign({ children }) {
  const places = useSyncExternalStore(subscribe, () => slots);
  const [hasPlace, setHasPlace] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setHasPlace(places.some(isShown));
    measure();
    const observer = new ResizeObserver(measure);
    for (const place of places) observer.observe(place);
    return () => observer.disconnect();
  }, [places]);
  return <>
    {places.map((node, index) => createPortal(children, node, `pill-${index}`))}
    {!hasPlace && <span className="nyds-sign-floating">{children}</span>}
  </>;
}
