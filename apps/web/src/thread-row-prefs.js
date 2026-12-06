// SPDX-License-Identifier: AGPL-3.0-only
// Shared thread row display preferences across desktop sidebar and mobile Agents list (T3 Code Mobile 2.5).
import { useEffect, useState } from "react";

const KEY = "noyau:thread-row-prefs";
const EVENT = "noyau:thread-row-prefs";
export const DEFAULT_THREAD_ROW_PREFS = Object.freeze({
  showEngine: true,
  showPrevEngine: true,
  showTime: true,
  showProject: true,
});

export function readThreadRowPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      showEngine: raw.showEngine !== false,
      showPrevEngine: raw.showPrevEngine !== false,
      showTime: raw.showTime !== false,
      showProject: raw.showProject !== false,
    };
  } catch {
    return { ...DEFAULT_THREAD_ROW_PREFS };
  }
}

export function writeThreadRowPrefs(patch) {
  const next = { ...readThreadRowPrefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
  return next;
}

export function useThreadRowPrefs() {
  const [prefs, setPrefs] = useState(readThreadRowPrefs);
  useEffect(() => {
    const sync = () => setPrefs(readThreadRowPrefs());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [prefs, writeThreadRowPrefs];
}
