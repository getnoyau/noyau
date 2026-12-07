// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from "react";

// Reply being written: each new block (paragraph, list, code) fades in.
// Only blocks added afterwards are marked; opening a conversation replays nothing.
export function useStreamFade(ref, active) {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root || typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        node.classList.add("ny-stream-in");
        node.addEventListener("animationend", () => node.classList.remove("ny-stream-in"), { once: true });
      }
    });
    observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [ref, active]);
}
