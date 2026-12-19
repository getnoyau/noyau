// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { localIsoDate } from "../todo-helpers.js";

const MINUTE_MS = 60_000;
const read = () => {
  const now = new Date();
  return { todayIso: localIsoDate(now), minutes: now.getHours() * 60 + now.getMinutes() };
};

// Today and the minute of the day, refreshed on each new minute and when the tab comes back.
export function useNow() {
  const [now, setNow] = useState(read);
  useEffect(() => {
    let timer;
    const tick = () => {
      clearTimeout(timer);
      setNow(read());
      timer = setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  return now;
}
