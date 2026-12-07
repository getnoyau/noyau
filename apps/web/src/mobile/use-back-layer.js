// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { backStack } from "./back-stack.js";

// While `open` is true, phone back calls `close` instead of leaving the view.
// Changing `generation` re-registers the layer (e.g. back cancelled by a confirmation: the layer stays open).
export function useBackLayer(open, close, generation = 0) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (open ? backStack().push(() => latest.current()) : undefined), [open, generation]);
}
