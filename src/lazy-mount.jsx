// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";

// One observer for every deferred block: hundreds of agents must not mean hundreds of observers.
const callbacks = new WeakMap();
let observer = null;
function watch(element, onVisible) {
  if (typeof IntersectionObserver === "undefined") { onVisible(); return () => {}; }
  observer ||= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const callback = callbacks.get(entry.target);
      observer.unobserve(entry.target);
      callbacks.delete(entry.target);
      callback?.();
    }
  }, { rootMargin: "600px 0px" });
  callbacks.set(element, onVisible);
  observer.observe(element);
  return () => { observer.unobserve(element); callbacks.delete(element); };
}

// Renders `placeholder(ref)` until it nears the viewport, then `children()` for good.
export function LazyMount({ eager = false, placeholder, children }) {
  const [shown, setShown] = useState(eager);
  const ref = useRef(null);
  useEffect(() => {
    if (shown) return undefined;
    // Once mounted, a block stays mounted even if the list grows or the item leaves.
    if (eager || !ref.current) { setShown(true); return undefined; }
    return watch(ref.current, () => setShown(true));
  }, [shown, eager]);
  if (shown || eager) return children();
  return placeholder(ref);
}

// Lists longer than this keep only their head in the DOM until scrolled.
export const LAZY_LIST_MIN = 60;

// Splits rendered items into a visible head and blocks of `size` behind one sized spacer each:
// 500 agents cost 40 rows of layout at boot instead of 500. Items whose key is in `keep` always render.
export function lazyList(elements, { head = 40, size = 24, estimate = 44, keep = [], name = "lazy", grid = false } = {}) {
  const list = React.Children.toArray(elements);
  if (list.length <= LAZY_LIST_MIN) return elements;
  const kept = new Set(keep.filter(Boolean).map(String));
  const keyOf = (element) => String(element?.key ?? "").replace(/^\.\$/, "");
  // A kept item may sit inside a wrapper (a team box in the sidebar): look a few levels down.
  const holds = (element, depth = 0) => {
    if (!React.isValidElement(element)) return false;
    if (element.key != null && kept.has(keyOf(element))) return true;
    return depth < 3 && React.Children.toArray(element.props?.children).some((child) => holds(child, depth + 1));
  };
  const out = list.slice(0, head);
  for (let start = head, index = 0; start < list.length; start += size, index++) {
    const block = list.slice(start, start + size);
    out.push(
      <LazyMount key={`${name}-block-${index}`} eager={kept.size > 0 && block.some((element) => holds(element))} placeholder={(ref) => (
        <div ref={ref} className="lazy-list-spacer" aria-hidden="true" style={{ height: `${Math.ceil(block.length / (grid ? 3 : 1)) * estimate}px`, ...(grid ? { gridColumn: "1 / -1" } : {}) }} />
      )}>{() => block}</LazyMount>,
    );
  }
  return out;
}
