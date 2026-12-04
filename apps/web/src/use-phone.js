// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

const QUERY = "(max-width: 640px)";
const matches = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(QUERY).matches);

// Phone layout switch (<= 640px) for markup that CSS alone cannot swap, such as icons.
export function usePhone() {
  const [phone, setPhone] = useState(matches);
  useEffect(() => {
    const media = window.matchMedia?.(QUERY);
    if (!media) return undefined;
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return phone;
}
