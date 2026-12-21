// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

// Same width as the CSS that drops the sidebar: from 760 px the desktop shell takes over.
const PHONE_QUERY = "(max-width: 759px)";
const matches = (query) => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches);

// Layout switch for markup that CSS alone cannot swap, such as icons or a different component tree.
export function useMediaQuery(query) {
  const [hit, setHit] = useState(() => matches(query));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const update = () => setHit(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [query]);
  return hit;
}

// Phone layout switch.
export function usePhone() {
  return useMediaQuery(PHONE_QUERY);
}
